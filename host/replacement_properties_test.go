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

func TestHeldReplacementRetiresOnlyThePreviousCommand(t *testing.T) {
	const seed = 315629
	server := execServer(t)
	check := func(steps uint8, nonce uint64) bool {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		token := fmt.Sprintf("%032x", nonce)
		address := wsURL(server, "/exec?session="+token+"&command=cat")
		var previous *websocket.Conn
		for step := 0; step <= 1+int(steps%4); step++ {
			current, _, err := websocket.Dial(ctx, address, nil)
			if err != nil {
				t.Logf("dial %d: %v", step, err)
				return false
			}
			defer current.CloseNow()
			line := fmt.Sprintf("%d:%d\n", nonce, step)
			if err := current.Write(ctx, websocket.MessageBinary, []byte(line)); err != nil {
				t.Logf("send to command %d: %v", step, err)
				return false
			}
			kind, data, err := current.Read(ctx)
			if err != nil || kind != websocket.MessageBinary || string(data) != "\x01"+line {
				t.Logf("command %d did not echo its own input: %s %q %v", step, kind, data, err)
				return false
			}
			if previous != nil {
				_, _, err := previous.Read(ctx)
				if websocket.CloseStatus(err) != websocket.StatusNormalClosure || !strings.Contains(closeReasonOf(err), sessionGone) {
					t.Logf("replacement %d did not retire the previous command: %v", step, err)
					return false
				}
			}
			previous = current
		}
		_ = previous.Close(websocket.StatusNormalClosure, "test complete")
		return true
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
