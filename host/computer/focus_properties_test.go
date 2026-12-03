package computer

import (
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"testing/quick"
)

func TestFocusPreviewKeepsTheLastFourLines(t *testing.T) {
	const seed = 48103
	check := func(count uint8, separators uint16, endsWithNewline bool, nonce uint16) bool {
		lines := make([]string, 5+int(count%4))
		var document strings.Builder
		for index := range lines {
			if !endsWithNewline || index < len(lines)-1 {
				lines[index] = fmt.Sprintf("段 %d：%d", nonce, index)
			}
			document.WriteString(lines[index])
			if index+1 < len(lines) {
				document.WriteString([]string{"\n", "\r", "\r\n", "\n"}[(separators>>(2*index))&3])
			}
		}
		text := document.String()
		want := "…" + strings.Join(lines[len(lines)-4:], "\n")
		got := focusFacts(focus{end: text, length: len([]rune(text))})["end"]
		if got == want {
			return true
		}
		t.Logf("document %q: preview %q, want %q", text, got, want)
		return false
	}
	if err := quick.Check(check, &quick.Config{Rand: rand.New(rand.NewSource(seed)), MaxCount: 64}); err != nil {
		t.Fatalf("seed %d: %v", seed, err)
	}
}
