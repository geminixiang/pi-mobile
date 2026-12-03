package main

import (
	"bytes"
	"context"
	"fmt"
	"math/rand"
	"net/http/httptest"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

func TestHeldCommandReleasesEveryDroppedLinkAndStillResumes(t *testing.T) {
	const seed = 2917525
	server := httptest.NewUnstartedServer(resumable("exec:", runCommand))
	listener := &trackingListener{Listener: server.Listener}
	server.Listener = listener
	server.Start()
	defer server.Close()

	check := func(modes uint8, count uint8, nonce uint64) bool {
		token := fmt.Sprintf("%032x", nonce)
		ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
		defer cancel()
		conn, tcp := dialTCP(t, wsURL(server, "/exec?session="+token+"&command=cat"))
		defer conn.CloseNow()
		defer func() {
			if session := takeSession("exec:"+token, digest("")); session != nil {
				session.kill(sessionGone)
			}
		}()
		for i := 0; i < 1+int(count%4); i++ {
			sent := byte(i + 1)
			if err := conn.Write(ctx, websocket.MessageBinary, []byte{sent}); err != nil {
				t.Logf("link %d could not send input: %v", i, err)
				return false
			}
			kind, data, err := conn.Read(ctx)
			if err != nil || kind != websocket.MessageBinary || !bytes.Equal(data, []byte{1, sent}) {
				t.Logf("link %d did not echo input: %s %x %v", i, kind, data, err)
				return false
			}
			switch modes & 3 {
			case 0:
				_ = tcp.SetLinger(0)
				_ = tcp.Close()
			case 1:
				_ = tcp.Close()
			default:
				_ = conn.CloseNow()
			}
			modes >>= 2
			waitFor(func() bool { return listener.open() == 0 })
			if open := listener.open(); open != 0 {
				t.Logf("link %d dropped but host kept %d socket(s) open", i, open)
				return false
			}
			conn, tcp = dialTCP(t, wsURL(server, fmt.Sprintf("/exec?attach=%s&received=%d", token, i+1)))
			defer conn.CloseNow()
			kind, data, err = conn.Read(ctx)
			if err != nil || kind != websocket.MessageText || string(data) != fmt.Sprintf(`{"received":%d}`, i+1) {
				t.Logf("link %d did not resume held work: %s %q %v", i+1, kind, data, err)
				return false
			}
		}
		_ = conn.Close(websocket.StatusNormalClosure, "test complete")
		waitFor(func() bool { return listener.open() == 0 })
		return listener.open() == 0
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
