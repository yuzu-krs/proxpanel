package service

import (
	"path/filepath"
	"testing"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

func authTestContainer(t *testing.T) *Container {
	t.Helper()
	dir := t.TempDir()
	store, err := sqlite.Open(t.Context(), filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	cipher, err := security.LoadOrInitMasterKey("", dir)
	if err != nil {
		t.Fatal(err)
	}
	return &Container{Store: store, Cipher: cipher}
}

const testPassword = "TestPass123!"

func TestSetupCreatesOneAdministrator(t *testing.T) {
	c := authTestContainer(t)
	ctx := t.Context()
	if _, _, _, err := c.InitializeSetup(ctx, SetupInitInput{Username: "admin"}, "", ""); err == nil {
		t.Fatal("setup accepted an empty password")
	}
	results := make(chan error, 2)
	for _, name := range []string{"first", "second"} {
		go func() {
			_, _, _, err := c.InitializeSetup(ctx, SetupInitInput{Username: name, Password: testPassword}, "", "")
			results <- err
		}()
	}
	first, second := <-results, <-results
	if (first == nil) == (second == nil) {
		t.Fatalf("expected exactly one successful setup, got %v and %v", first, second)
	}
	if count, err := c.Store.Users().Count(ctx); err != nil || count != 1 {
		t.Fatalf("setup created %d users, err=%v", count, err)
	}
}

func TestTOTPEnrollmentPreservesEnabledFactor(t *testing.T) {
	c := authTestContainer(t)
	ctx := t.Context()
	u, _, _, err := c.InitializeSetup(ctx, SetupInitInput{Username: "owner", Password: testPassword}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	secret, _, err := c.BeginTOTPSetup(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	code, err := security.GenerateTOTPCodeAt(secret, domain.NowUTC())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.EnableTOTP(ctx, u.ID, code); err != nil {
		t.Fatal(err)
	}
	if secret, uri, err := c.BeginTOTPSetup(ctx, u.ID); err == nil || secret != "" || uri != "" {
		t.Fatal("setup must preserve an enabled factor")
	}
	if _, _, _, err := c.Login(ctx, u.Username, testPassword, "", "", ""); err == nil {
		t.Fatal("login requires the enrolled factor")
	}
	if _, _, _, err := c.Login(ctx, u.Username, testPassword, code, "", ""); err != nil {
		t.Fatal(err)
	}
	// An incomplete record must still enforce the enabled factor.
	current, err := c.Store.Users().GetByID(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.TOTPSecretEnc = ""
	if err := c.Store.Users().Update(ctx, current); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err := c.Login(ctx, u.Username, testPassword, "", "", ""); err == nil {
		t.Fatal("login succeeded despite missing TOTP secret")
	}
}

func TestCredentialRevocation(t *testing.T) {
	c := authTestContainer(t)
	ctx := t.Context()
	u, session, _, err := c.InitializeSetup(ctx, SetupInitInput{Username: "owner", Password: testPassword}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	assertTokens := func(session, pat string, valid bool) {
		t.Helper()
		for kind, token := range map[string]string{"session": session, "PAT": pat} {
			if _, _, err := c.AuthenticateClientToken(ctx, token); (err == nil) != valid {
				t.Fatalf("%s: expected valid=%t, got %v", kind, valid, err)
			}
		}
	}
	_, pat, err := c.CreatePAT(ctx, u.ID, "old")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.ChangePassword(ctx, u.ID, "incorrect", "NewPass123!"); err == nil {
		t.Fatal("expected current password verification")
	}
	assertTokens(session, pat, true)
	if _, err := c.ChangePassword(ctx, u.ID, testPassword, "NewPass123!"); err != nil {
		t.Fatal(err)
	}
	assertTokens(session, pat, false)
	if err := c.Store.Users().Update(ctx, u); err == nil {
		t.Fatal("stale profile update restored outdated credentials")
	}
	if _, _, err := c.createSessionForUser(ctx, u, "", ""); err == nil {
		t.Fatal("created a session with an outdated user record")
	}
	_, session, _, err = c.Login(ctx, u.Username, "NewPass123!", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	_, pat, err = c.CreatePAT(ctx, u.ID, "new")
	if err != nil {
		t.Fatal(err)
	}
	assertTokens(session, pat, true)
	for _, active := range []bool{false, true} {
		if _, err := c.UpdateUser(ctx, u.ID, UpdateUserInput{IsActive: &active}); err != nil {
			t.Fatal(err)
		}
	}
	assertTokens(session, pat, false)
}
