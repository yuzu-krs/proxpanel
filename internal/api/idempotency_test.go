package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

func TestIdempotentRequestReservesBeforeExecuting(t *testing.T) {
	ctx := t.Context()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "proxpanel.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	svc := &service.Container{Store: store}
	key, _, err := svc.CreateExternalAPIKey(ctx, "idempotency", []string{domain.ScopeServersWrite}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	server := &Server{svc: svc}
	request := func(body string) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/api/external/v1/servers", strings.NewReader(body))
		req.Header.Set("Idempotency-Key", "same-request")
		return req.WithContext(context.WithValue(ctx, ctxKeyExternalAK, key))
	}
	unexpected := func([]byte) (int, any, error) {
		t.Fatal("duplicate request executed the operation")
		return 0, nil, nil
	}
	initial := httptest.NewRecorder()
	server.runIdempotent(initial, request("{}"), func([]byte) (int, any, error) {
		pending := httptest.NewRecorder()
		server.runIdempotent(pending, request("{}"), unexpected)
		if pending.Code != http.StatusConflict || !strings.Contains(pending.Body.String(), "IDEMPOTENCY_IN_PROGRESS") {
			t.Fatalf("pending request: %d %s", pending.Code, pending.Body.String())
		}
		return http.StatusCreated, map[string]string{"id": "server"}, nil
	})
	replay := httptest.NewRecorder()
	server.runIdempotent(replay, request("{}"), unexpected)
	if initial.Code != http.StatusCreated || replay.Code != initial.Code ||
		replay.Header().Get("Idempotent-Replayed") != "true" || replay.Body.String() != initial.Body.String() {
		t.Fatalf("unexpected replay: %d %s", replay.Code, replay.Body.String())
	}
	mismatch := httptest.NewRecorder()
	server.runIdempotent(mismatch, request(`{"name":"different"}`), unexpected)
	if mismatch.Code != http.StatusUnprocessableEntity {
		t.Fatalf("mismatched request: %d %s", mismatch.Code, mismatch.Body.String())
	}
}
