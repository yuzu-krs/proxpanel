package api_test

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/api"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

func TestPanelSecurity(t *testing.T) {
	ctx := t.Context()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "panel.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	svc := &service.Container{Store: store}
	u, session, _, err := svc.InitializeSetup(ctx, service.SetupInitInput{Username: "owner", Password: "InitialPass123!"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	_, pat, err := svc.CreatePAT(ctx, u.ID, "automation")
	if err != nil {
		t.Fatal(err)
	}
	handler := api.NewRouter(svc)
	request := func(method, path, body, origin, token string, want int) {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if token == session {
			r.AddCookie(&http.Cookie{Name: "proxpanel_session", Value: session})
		} else if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: got %d, want %d", method, path, w.Code, want)
		}
	}
	request("POST", "/internal/agent/v1/events", "{}", "", "", 401)
	request("POST", "/api/v1/auth/logout", "", "https://other.example", session, 403)
	request("GET", "/api/v1/auth/me", "", "", session, 200)
	request("GET", "/api/v1/auth/me", "", "", pat, 200)
	for _, path := range []string{"/auth/totp/setup", "/auth/password", "/auth/tokens"} {
		request("POST", "/api/v1"+path, "{}", "", pat, 403)
	}
	request("POST", "/api/v1/auth/password", `{"new_password":"ChangedPass123!"}`, "", session, 401)
	request("POST", "/api/v1/auth/password", `{"current_password":"InitialPass123!","new_password":"ChangedPass123!"}`, "http://example.com", session, 200)
	request("GET", "/api/v1/auth/me", "", "", session, 401)
	request("GET", "/api/v1/auth/me", "", "", pat, 401)
}

func TestNodeEnrollmentAndIdentity(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	store, err := sqlite.Open(ctx, filepath.Join(dir, "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ca, err := security.LoadOrInitCA(dir)
	if err != nil {
		t.Fatal(err)
	}
	svc := &service.Container{Store: store, CA: ca}
	node, token, err := svc.CreateRemoteNode(ctx, "remote", "node.example", 1024, 1024)
	if err != nil {
		t.Fatal(err)
	}
	handler := api.NewRouter(svc)

	enroll := func(want int) *httptest.ResponseRecorder {
		t.Helper()
		body := fmt.Sprintf(`{"enrollment_token":%q}`, token)
		r := httptest.NewRequest("POST", "/internal/agent/v1/enroll", strings.NewReader(body))
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("enrollment status %d, want %d", w.Code, want)
		}
		return w
	}
	res := enroll(200)
	enroll(401)
	var result struct {
		Cert string `json:"cert_pem"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	block, _ := pem.Decode([]byte(result.Cert))
	if block == nil {
		t.Fatal("missing node certificate")
	}
	peer, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	registered, err := store.Nodes().GetByID(ctx, node.ID)
	if err != nil || registered.CertFingerprint != security.CertFingerprint(peer) {
		t.Fatal("registration mismatch")
	}

	// Exercise the handler with and without a verified client chain.
	body := fmt.Sprintf(`{"node_id":%q,"server_id":"not-assigned"}`, node.ID)
	r := httptest.NewRequest("POST", "/internal/agent/v1/events", strings.NewReader(body))
	r.TLS = &tls.ConnectionState{PeerCertificates: []*x509.Certificate{peer}}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatalf("unverified peer: got %d", w.Code)
	}
	r = httptest.NewRequest("POST", "/internal/agent/v1/events", strings.NewReader(body))
	r.TLS = &tls.ConnectionState{PeerCertificates: []*x509.Certificate{peer}, VerifiedChains: [][]*x509.Certificate{{peer, ca.Cert}}}
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("unassigned server: got %d", w.Code)
	}
}
