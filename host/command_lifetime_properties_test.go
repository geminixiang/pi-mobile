package main

import (
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"testing/quick"
	"time"

	"github.com/coder/websocket"
)

func TestClosingAnOrdinaryCommandLinkStopsItsDescendant(t *testing.T) {
	const seed = 414106
	server := httptest.NewServer(http.HandlerFunc(runCommand))
	defer server.Close()
	check := func(nonce uint32, normal bool) bool {
		marker := fmt.Sprintf("pi-prop-child-%d-%d", os.Getpid(), nonce)
		find := func() int {
			out, _ := exec.Command("pgrep", "-f", "^"+marker+" 300$").Output()
			pid, _ := strconv.Atoi(strings.TrimSpace(string(out)))
			return pid
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		command := fmt.Sprintf("(exec -a %s sleep 300) & echo ready; wait", marker)
		address := "ws" + strings.TrimPrefix(server.URL, "http") + "/exec?command=" + url.QueryEscape(command)
		conn, _, err := websocket.Dial(ctx, address, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.CloseNow()
		if _, data, err := conn.Read(ctx); err != nil || string(data) != "\x01ready\n" {
			t.Fatalf("command did not start: %q %v", data, err)
		}
		for find() == 0 && ctx.Err() == nil {
			time.Sleep(10 * time.Millisecond)
		}
		if find() == 0 {
			t.Fatal("no descendant started")
		}
		defer func() {
			if pid := find(); pid > 0 {
				if child, err := os.FindProcess(pid); err == nil {
					_ = child.Kill()
				}
			}
		}()
		if normal {
			_ = conn.Close(websocket.StatusNormalClosure, "done")
		} else {
			_ = conn.CloseNow()
		}
		for find() != 0 && ctx.Err() == nil {
			time.Sleep(10 * time.Millisecond)
		}
		return find() == 0
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 8}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
