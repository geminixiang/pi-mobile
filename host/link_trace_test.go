package main

import (
	"context"
	"log"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type traceLines chan string

func (lines traceLines) Write(data []byte) (int, error) {
	lines <- string(data)
	return len(data), nil
}

func TestHeldLinkTraceUsesTheSameNonCredentialIDAcrossRequests(t *testing.T) {
	const id = "l-effeeddccbbaa99887766554"
	const token = "11112222333344445555666677778888"
	const key = "not-for-the-log"
	const command = "echo private-command; cat"
	lines := make(traceLines, 64)
	previous := log.Writer()
	log.SetOutput(lines)
	defer log.SetOutput(previous)
	server := httptest.NewServer(traceLinks(resumable("exec:", runCommand)))
	defer server.Close()

	expect := func(event string) {
		t.Helper()
		select {
		case line := <-lines:
			if !strings.Contains(line, "link="+id+" endpoint=/exec event="+event) {
				t.Fatalf("wanted %s in trace, got %q", event, line)
			}
			for _, secret := range []string{token, key, command, "private-command"} {
				if strings.Contains(line, secret) {
					t.Fatal("trace emitted request data")
				}
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("missing trace event %s", event)
		}
	}
	query := url.Values{"key": {key}, protocol.LinkParam: {id}}
	query.Set("session", token)
	query.Set("command", command)
	first := dial(t, wsURL(server, "/exec?"+query.Encode()))
	defer first.CloseNow()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, _, err := first.Read(ctx); err != nil {
		t.Fatal(err)
	}
	expect("start")
	first.CloseNow()
	expect("detach")

	query.Del("session")
	query.Del("command")
	query.Set("attach", token)
	query.Set("received", "1")
	second := dial(t, wsURL(server, "/exec?"+query.Encode()))
	defer second.CloseNow()
	if _, _, err := second.Read(ctx); err != nil {
		t.Fatal(err)
	}
	expect("attach")
	second.CloseNow()
	expect("detach")

	session := takeSession("exec:"+token, digest(key))
	if session == nil {
		t.Fatal("the command was not held")
	}
	session.mu.Lock()
	if _, ok := session.link.(away); !ok {
		session.mu.Unlock()
		t.Fatal("the session did not detach")
	}
	session.link = away{until: time.Now().Add(-time.Second)}
	session.mu.Unlock()
	session.expire()
	expect("expire")

	third := dial(t, wsURL(server, "/exec?"+query.Encode()))
	defer third.CloseNow()
	_, _, reason := readAll(t, third, time.Second)
	if !strings.Contains(reason, sessionGone) {
		t.Fatalf("close %q", reason)
	}
	expect("refuse")
}
