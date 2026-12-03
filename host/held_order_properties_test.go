package main

import (
	"context"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"sync"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

type gatedInput struct {
	io.WriteCloser
	first, second    string
	entered, release chan struct{}
	secondWritten    chan struct{}
}

func (g gatedInput) Write(data []byte) (int, error) {
	if string(data) == g.first {
		close(g.entered)
		<-g.release
	}
	n, err := g.WriteCloser.Write(data)
	if string(data) == g.second {
		close(g.secondWritten)
	}
	return n, err
}

func TestAcknowledgedInputCannotBeOvertakenAcrossLinks(t *testing.T) {
	const seed = 5503545
	check := func(nonce uint64) bool {
		token := fmt.Sprintf("%032x", nonce)
		gate := gatedInput{
			first: fmt.Sprintf("first:%d\n", nonce), second: fmt.Sprintf("second:%d\n", nonce),
			entered: make(chan struct{}), release: make(chan struct{}), secondWritten: make(chan struct{}),
		}
		release := sync.OnceFunc(func() { close(gate.release) })
		server := httptest.NewServer(resumable("order:", func(w http.ResponseWriter, r *http.Request) {
			conn, ok := accept(w, r)
			if !ok {
				return
			}
			ctx, cancel := context.WithCancel(context.Background())
			session, err := startHeld("order:"+token, digest(""), exec.CommandContext(ctx, "cat"), cancel, nil, true, conn, r.Context(), linkTrace{})
			if err != nil {
				cancel()
				_ = conn.Close(websocket.StatusInternalError, err.Error())
				return
			}
			session.mu.Lock()
			stdin := gate
			stdin.WriteCloser = session.stdin
			session.stdin = stdin
			session.mu.Unlock()
			session.serve(conn, r.Context())
		}))
		defer server.Close()
		defer release()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		first := dial(t, wsURL(server, "/"))
		defer first.CloseNow()
		if err := first.Write(ctx, websocket.MessageBinary, []byte(gate.first)); err != nil {
			t.Fatal(err)
		}
		select {
		case <-gate.entered:
		case <-ctx.Done():
			t.Log("first input never entered the stdin pipe")
			return false
		}
		_ = first.CloseNow()
		second := dial(t, wsURL(server, "/?attach="+token+"&received=0"))
		defer second.CloseNow()
		if kind, data, err := second.Read(ctx); err != nil || kind != websocket.MessageText || string(data) != `{"received":1}` {
			t.Logf("new link did not acknowledge the old input: %s %q %v", kind, data, err)
			return false
		}
		if err := second.Write(ctx, websocket.MessageBinary, []byte(gate.second)); err != nil {
			t.Fatal(err)
		}
		timer := time.NewTimer(75 * time.Millisecond)
		defer timer.Stop()
		select {
		case <-gate.secondWritten:
		case <-timer.C:
		}
		release()
		if err := second.Write(ctx, websocket.MessageText, []byte("eof")); err != nil {
			t.Fatal(err)
		}
		out, texts, reason := readAll(t, second, 2*time.Second)
		if want := gate.first + gate.second; out != want || len(texts) != 1 || texts[0] != `{"exit":0}` {
			t.Logf("output %q, want %q; texts %q, close %q", out, want, texts, reason)
			return false
		}
		return true
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
