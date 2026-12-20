package webui

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"net/http"
	"strings"
	"sync"
)

//go:embed all:dist
var rawDistFS embed.FS

var (
	buildHashOnce sync.Once
	buildHashVal  string
)

// BuildHash returns a short content hash of the embedded SPA index.html so open browser tabs can detect updates.
func BuildHash() string {
	buildHashOnce.Do(func() {
		b, err := fs.ReadFile(rawDistFS, "dist/index.html")
		if err != nil {
			buildHashVal = "dev"
			return
		}
		sum := sha256.Sum256(b)
		buildHashVal = hex.EncodeToString(sum[:6])
	})
	return buildHashVal
}

// SPAHandler serves the embedded React/Vite SPA and falls back unknown non-API routes to index.html.
func SPAHandler() http.Handler {
	sub, err := fs.Sub(rawDistFS, "dist")
	if err != nil {
		return http.NotFoundHandler()
	}
	fileServer := http.FileServer(http.FS(sub))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/internal/") {
			http.NotFound(w, r)
			return
		}
		cleanPath := strings.TrimPrefix(r.URL.Path, "/")
		if cleanPath != "" && cleanPath != "index.html" {
			if f, err := sub.Open(cleanPath); err == nil {
				_ = f.Close()
				if strings.HasPrefix(cleanPath, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		// Serve index.html with no-cache so browser refreshes always load the latest bundle
		indexBytes, err := fs.ReadFile(sub, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(indexBytes)
	})
}
