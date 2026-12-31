package api_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/api"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

type testLoginStartup struct {
	enabled bool
	writes  int
	err     error
}

func (s *testLoginStartup) Enabled() (bool, error) { return s.enabled, nil }

func (s *testLoginStartup) SetEnabled(enabled bool) error {
	s.writes++
	if s.err != nil {
		return s.err
	}
	s.enabled = enabled
	return nil
}

func TestLoginStartupPreference(t *testing.T) {
	ctx := t.Context()
	store, err := sqlite.Open(ctx, filepath.Join(t.TempDir(), "startup.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	login := &testLoginStartup{}
	svc := &service.Container{Store: store, LoginStartup: login}
	svc.InitLoginStartup(ctx)
	if login.writes != 0 {
		t.Fatal("registered before setup")
	}

	router := api.NewRouter(svc)
	setup := httptest.NewRequest("POST", "/api/v1/setup/initialize", strings.NewReader(`{"username":"owner","password":"InitialPass123!"}`))
	out := httptest.NewRecorder()
	router.ServeHTTP(out, setup)
	if out.Code != 201 || !login.enabled || login.writes != 1 {
		t.Fatalf("first setup: %d, registration: %+v", out.Code, login)
	}
	cookies := out.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatal("missing setup session cookie")
	}
	sess := cookies[0]
	req := func(method, body string, cookie *http.Cookie, want int) map[string]bool {
		t.Helper()
		r := httptest.NewRequest(method, "/api/v1/admin/startup", strings.NewReader(body))
		if cookie != nil {
			r.AddCookie(cookie)
		}
		resp := httptest.NewRecorder()
		router.ServeHTTP(resp, r)
		if resp.Code != want {
			t.Fatalf("%s: got %d, want %d: %s", method, resp.Code, want, resp.Body)
		}
		var status map[string]bool
		if want == 200 {
			if err := json.Unmarshal(resp.Body.Bytes(), &status); err != nil {
				t.Fatal(err)
			}
		}
		return status
	}

	req("GET", "", nil, 401)
	_, _, err = svc.CreateUser(ctx, service.CreateUserInput{Username: "member", Email: "member@example.com", Password: "MemberPass123!"})
	if err != nil {
		t.Fatal(err)
	}
	_, memberSession, _, err := svc.Login(ctx, "member", "MemberPass123!", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	member := &http.Cookie{Name: sess.Name, Value: memberSession}
	req("GET", "", member, 403)
	req("PUT", `{"enabled":false}`, member, 403)
	if st := req("GET", "", sess, 200); !st["supported"] || !st["enabled"] {
		t.Fatal(st)
	}
	req("PUT", "{}", sess, http.StatusUnprocessableEntity)
	if st := req("PUT", `{"enabled":false}`, sess, 200); st["enabled"] || !st["supported"] {
		t.Fatal(st)
	}
	reboot := &service.Container{Store: store, LoginStartup: login}
	reboot.InitLoginStartup(ctx)
	if login.enabled || login.writes != 2 {
		t.Fatal("opt-out lost on restart")
	}

	login.err = errors.New("write denied")
	req("PUT", `{"enabled":true}`, sess, 500)
	if login.enabled {
		t.Fatal("failed write changed startup")
	}
	login.err = nil
	if st := req("PUT", `{"enabled":true}`, sess, 200); !st["enabled"] {
		t.Fatal(st)
	}

	svc.LoginStartup = nil
	if st := req("GET", "", sess, 200); st["supported"] || st["enabled"] {
		t.Fatal(st)
	}
	req("PUT", `{"enabled":true}`, sess, http.StatusUnprocessableEntity)
}
