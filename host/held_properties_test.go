package main

import (
	"bytes"
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

func TestRawHeldOutputSurvivesCommandExitForAnyPayload(t *testing.T) {
	const seed = 2616131
	path := filepath.Join(t.TempDir(), "payload")
	var session atomic.Uint64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		command := func(ctx context.Context) *exec.Cmd {
			return exec.CommandContext(ctx, "cat", path)
		}
		serveHeld(w, r, fmt.Sprintf("env:%032x", session.Add(1)), command, nil, false, "property output")
	}))
	defer server.Close()

	check := func(length uint16, contentSeed int64) bool {
		want := make([]byte, (2<<20)+int(length)*32)
		_, _ = rand.New(rand.NewSource(contentSeed)).Read(want)
		if err := os.WriteFile(path, want, 0600); err != nil {
			t.Fatal(err)
		}
		conn := dial(t, wsURL(server, "/"))
		defer conn.CloseNow()
		conn.SetReadLimit(int64(len(want) + 1))
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		var got bytes.Buffer
		for {
			kind, data, err := conn.Read(ctx)
			if err != nil {
				if websocket.CloseStatus(err) == websocket.StatusNormalClosure && bytes.Equal(got.Bytes(), want) {
					return true
				}
				t.Logf("received %d of %d bytes, close: %v", got.Len(), len(want), err)
				return false
			}
			if kind != websocket.MessageBinary || got.Len()+len(data) > len(want) {
				t.Logf("unexpected %s message: %d bytes after %d of %d", kind, len(data), got.Len(), len(want))
				return false
			}
			got.Write(data)
		}
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
