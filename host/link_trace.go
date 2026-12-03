package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log"
	"net/http"
	"strings"
)

type linkTrace struct {
	id       string
	endpoint string
}

type linkTraceKey struct{}

func traceLinks(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Query().Get(protocol.LinkParam)
		value, prefixed := strings.CutPrefix(id, "l-")
		if !prefixed || len(value) != 24 {
			id = "h-" + rand.Text()
		} else if _, err := hex.DecodeString(value); err != nil {
			id = "h-" + rand.Text()
		}
		trace := linkTrace{id: id, endpoint: r.URL.Path}
		next(w, r.WithContext(context.WithValue(r.Context(), linkTraceKey{}, trace)))
	}
}

func requestTrace(r *http.Request) linkTrace {
	trace, _ := r.Context().Value(linkTraceKey{}).(linkTrace)
	return trace
}

func (t linkTrace) event(kind, detail string) {
	if t.id == "" {
		return
	}
	if detail == "" {
		log.Printf("computer link=%s endpoint=%s event=%s", t.id, t.endpoint, kind)
		return
	}
	log.Printf("computer link=%s endpoint=%s event=%s %s", t.id, t.endpoint, kind, detail)
}
