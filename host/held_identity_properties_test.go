package main

import (
	"context"
	"fmt"
	"math/rand"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

func TestHeldRegistryReturnsACommandOnlyToItsOwner(t *testing.T) {
	const seed = 70415
	server := execServer(t)
	check := func(nonce uint64, key uint32) bool {
		token := fmt.Sprintf("%032x", nonce)
		owner := fmt.Sprintf("owner-%x", key)
		other := fmt.Sprintf("other-%x", key)
		conn := dial(t, wsURL(server, "/exec?session="+token+"&key="+owner+"&command=cat"))
		defer conn.CloseNow()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		defer func() {
			_ = conn.Write(ctx, websocket.MessageText, []byte("eof"))
			_ = conn.Close(websocket.StatusNormalClosure, "test complete")
		}()
		if err := conn.Write(ctx, websocket.MessageBinary, []byte{1}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := conn.Read(ctx); err != nil {
			t.Fatal(err)
		}
		if !ownsHeld("exec:"+token, owner) {
			t.Fatal("no held command for the owner")
		}
		if ownsHeld("exec:"+token, other) {
			t.Log("registry returned a command to a different pairing identity")
			return false
		}
		return true
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}

func ownsHeld(id, key string) bool {
	return takeSession(id, digest(key)) != nil
}
