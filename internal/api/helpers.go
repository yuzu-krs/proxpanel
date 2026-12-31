package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

type ctxKey string

const (
	ctxKeyUser       ctxKey = "auth_user"
	ctxKeySession    ctxKey = "auth_session"
	ctxKeyExternalAK ctxKey = "auth_ext_key"
	sessionCookie    string = "proxpanel_session"
)

func currentUser(r *http.Request) *domain.User {
	u, _ := r.Context().Value(ctxKeyUser).(*domain.User)
	return u
}

func currentExternalKey(r *http.Request) *domain.ExternalAPIKey {
	k, _ := r.Context().Value(ctxKeyExternalAK).(*domain.ExternalAPIKey)
	return k
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil || host == "" {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	// Only the direct loopback relay can attest to its immediate upstream peer.
	// Earlier entries may have been supplied by the original client.
	ip := net.ParseIP(host)
	if ip == nil {
		return ""
	}
	if ip.IsLoopback() {
		values := r.Header.Values("X-Forwarded-For")
		if len(values) > 0 {
			chain := values[len(values)-1]
			last := strings.TrimSpace(chain[strings.LastIndexByte(chain, ',')+1:])
			if forwarded := net.ParseIP(last); forwarded != nil {
				return forwarded.String()
			}
			return ""
		}
	}
	return ip.String()
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if payload != nil {
		_ = json.NewEncoder(w).Encode(payload)
	}
}

func writeError(w http.ResponseWriter, err error) {
	if err == nil {
		return
	}
	status, payload := errorResponse(err)
	writeJSON(w, status, payload)
}

func errorResponse(err error) (int, map[string]any) {
	var appErr *domain.AppError
	if errors.As(err, &appErr) {
		status := appErr.HTTPStatus
		if status <= 0 {
			status = http.StatusBadRequest
		}
		return status, map[string]any{
			"error": map[string]any{
				"code":       appErr.Code,
				"message":    appErr.Message,
				"details":    appErr.Details,
				"request_id": "req_" + domain.ShortID(domain.NewID()),
			},
		}
	}
	if errors.Is(err, domain.ErrNoRows) {
		return http.StatusNotFound, map[string]any{
			"error": map[string]any{
				"code":    "NOT_FOUND",
				"message": "対象のリソースが見つかりません。",
			},
		}
	}
	return http.StatusInternalServerError, map[string]any{
		"error": map[string]any{
			"code":    "INTERNAL_ERROR",
			"message": "サーバー内部エラーが発生しました。",
		},
	}
}

const maxJSONBytes = 2 << 20

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, maxJSONBytes))
	if err := dec.Decode(dst); err != nil || dec.Decode(new(any)) != io.EOF {
		return domain.ErrValidation("リクエストJSONの形式が不正です。", nil)
	}
	return nil
}

// rateLimiter implements a lightweight in-memory fixed-window rate limiter per IP or API key.
type rateLimiter struct {
	mu        sync.Mutex
	limit     int
	window    time.Duration
	buckets   map[string]*rlBucket
	nextSweep time.Time
}

type rlBucket struct {
	count   int
	resetAt time.Time
}

func newRateLimiter(limit int, window time.Duration) *rateLimiter {
	return &rateLimiter{
		limit:   limit,
		window:  window,
		buckets: make(map[string]*rlBucket),
	}
}

func (rl *rateLimiter) Allow(key string) (allowed bool, remaining int) {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()
	if !now.Before(rl.nextSweep) {
		for k, bucket := range rl.buckets {
			if !now.Before(bucket.resetAt) {
				delete(rl.buckets, k)
			}
		}
		rl.nextSweep = now.Add(rl.window)
	}
	b, ok := rl.buckets[key]
	if !ok || now.After(b.resetAt) {
		rl.buckets[key] = &rlBucket{count: 1, resetAt: now.Add(rl.window)}
		return true, rl.limit - 1
	}
	if b.count >= rl.limit {
		return false, 0
	}
	b.count++
	return true, rl.limit - b.count
}

func withUserCtx(ctx context.Context, u *domain.User, sess *domain.Session) context.Context {
	ctx = context.WithValue(ctx, ctxKeyUser, u)
	if sess != nil {
		ctx = context.WithValue(ctx, ctxKeySession, sess)
	}
	return ctx
}
