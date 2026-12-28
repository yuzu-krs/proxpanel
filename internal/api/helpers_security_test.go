package api

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestClientIPUsesOnlyLocalRelaysImmediatePeer(t *testing.T) {
	for _, tc := range []struct{ remote, forwarded, want string }{
		{"192.0.2.1:443", "203.0.113.1", "192.0.2.1"},
		{"127.0.0.1:443", "203.0.113.1, 192.0.2.1", "192.0.2.1"},
		{"[::1]:443", "192.0.2.1, invalid", ""},
		{"127.0.0.1:443", "2001:db8:0::1", "2001:db8::1"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = tc.remote
		r.Header.Set("X-Forwarded-For", tc.forwarded)
		if got := clientIP(r); got != tc.want {
			t.Errorf("peer %q, forwarded %q: got %q, want %q", tc.remote, tc.forwarded, got, tc.want)
		}
	}
}

func TestDecodeJSONRejectsTrailingInput(t *testing.T) {
	for _, body := range []string{"{} {}", "{}" + strings.Repeat(" ", maxJSONBytes)} {
		r := httptest.NewRequest("POST", "/", strings.NewReader(body))
		if decodeJSON(r, &struct{}{}) == nil {
			t.Errorf("accepted invalid request of length %d", len(body))
		}
	}
}
