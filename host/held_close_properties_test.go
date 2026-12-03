package main

import (
	"context"
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

func TestNormalCloseMakesHeldWorkUnavailableToResume(t *testing.T) {
	const seed = 291316
	server := execServer(t)
	check := func(nonce uint64, input uint8) bool {
		token := fmt.Sprintf("%032x", nonce)
		conn := dial(t, wsURL(server, "/exec?session="+token+"&command=cat"))
		defer conn.CloseNow()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := conn.Write(ctx, websocket.MessageBinary, []byte{input}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := conn.Read(ctx); err != nil {
			t.Fatal(err)
		}
		if err := conn.Close(websocket.StatusNormalClosure, fmt.Sprint(nonce)); err != nil {
			t.Fatal(err)
		}
		waitFor(func() bool { return takeSession("exec:"+token, digest("")) == nil })
		if takeSession("exec:"+token, digest("")) != nil {
			t.Log("normal close left a resumable command")
			return false
		}
		resume := dial(t, wsURL(server, "/exec?attach="+token+"&received=1"))
		defer resume.CloseNow()
		_, _, reason := readAll(t, resume, 2*time.Second)
		if !strings.Contains(reason, sessionGone) {
			t.Logf("resuming a closed command answered %q", reason)
			return false
		}
		return true
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
