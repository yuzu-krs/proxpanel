package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDuplicateLaunchDoesNotTouchData(t *testing.T) {
	current := httptest.NewServer(http.NotFoundHandler())
	defer current.Close()
	dir := t.TempDir()
	err := runServerProcess(t.Context(), true, current.Listener.Addr().String(), "", dir, "mock", true, "", "", false)
	if err == nil {
		t.Fatal("second instance accepted the same port")
	}
	if _, err := os.Stat(filepath.Join(dir, "proxpanel.db")); !os.IsNotExist(err) {
		t.Fatal("duplicate launch accessed the database")
	}
}

func TestPanelRunning(t *testing.T) {
	for _, tc := range []struct {
		response string
		want     bool
	}{
		{`{"status":"ok","all_in_one":true}`, true},
		{`{"status":"ok"}`, false},
		{`{"status":"down","all_in_one":true}`, false},
		{"Not a panel", false},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/health" {
				http.NotFound(w, r)
				return
			}
			_, _ = w.Write([]byte(tc.response))
		}))
		got := panelRunning(srv.URL)
		srv.Close()
		if got != tc.want {
			t.Errorf("health %q: got %v, want %v", tc.response, got, tc.want)
		}
	}
}
