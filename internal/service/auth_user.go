package service

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/repository"
	"github.com/yuzu-krs/proxpanel/internal/security"
)

var usernameValidRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{1,31}$`)

type SetupInitInput struct {
	Email         string `json:"email"`
	Username      string `json:"username"`
	DisplayName   string `json:"display_name"`
	Password      string `json:"password"`
	ProxlaneToken string `json:"proxlane_token,omitempty"`
}

func (c *Container) IsSetupCompleted(ctx context.Context) (bool, error) {
	n, err := c.Store.Users().Count(ctx)
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (c *Container) InitializeSetup(ctx context.Context, in SetupInitInput, ip, ua string) (*domain.User, string, string, error) {
	email := strings.TrimSpace(in.Email)
	if email == "" {
		uClean := strings.ToLower(strings.TrimSpace(in.Username))
		if uClean == "" {
			uClean = "admin"
		}
		email = uClean + "@proxpanel.local"
	}
	var user *domain.User
	var rawSessToken, csrfToken string
	// Serialize the first-user check, administrator creation and initial session.
	err := c.Store.WithTx(ctx, func(tx repository.Store) error {
		setup := &Container{Store: tx}
		done, err := setup.IsSetupCompleted(ctx)
		if err != nil {
			return err
		}
		if done {
			return domain.ErrForbidden("初期セットアップは既に完了しています。")
		}
		if strings.TrimSpace(in.Password) == "" {
			return domain.ErrValidation("管理者パスワードを入力してください。", nil)
		}
		user, _, err = setup.CreateUser(ctx, CreateUserInput{
			Email:       email,
			Username:    in.Username,
			DisplayName: in.DisplayName,
			Password:    in.Password,
			GlobalRole:  domain.GlobalRoleAdmin,
		})
		if err != nil {
			return err
		}
		rawSessToken, csrfToken, err = setup.createSessionForUser(ctx, user, ip, ua)
		return err
	})
	if err != nil {
		return nil, "", "", err
	}

	if strings.TrimSpace(in.ProxlaneToken) != "" {
		_, _ = c.SetProxlaneToken(ctx, in.ProxlaneToken)
	}

	c.RecordAudit(ctx, "user", &user.ID, user.Username, nil, "setup.initialize", "user", user.ID, ip, nil)
	return user, rawSessToken, csrfToken, nil
}

func (c *Container) Login(ctx context.Context, identifier, password, totpCode, ip, ua string) (*domain.User, string, string, error) {
	u, err := c.Store.Users().GetByEmailOrUsername(ctx, identifier)
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			return nil, "", "", domain.ErrUnauthorized("メールアドレス/ユーザー名またはパスワードが正しくありません。")
		}
		return nil, "", "", err
	}
	if !u.IsActive {
		return nil, "", "", domain.ErrForbidden("このアカウントは現在無効化されています。")
	}
	if !security.VerifyPassword(password, u.PasswordHash) {
		return nil, "", "", domain.ErrUnauthorized("メールアドレス/ユーザー名またはパスワードが正しくありません。")
	}

	if u.TOTPEnabled {
		if strings.TrimSpace(totpCode) == "" {
			return nil, "", "", domain.NewError(401, "TOTP_REQUIRED", "二要素認証（2FA）の6桁コードを入力してください。", nil)
		}
		plainSecret, decErr := c.Cipher.Decrypt(u.TOTPSecretEnc)
		if decErr != nil || plainSecret == "" || !security.VerifyTOTPCode(plainSecret, totpCode, domain.NowUTC()) {
			return nil, "", "", domain.NewError(401, "TOTP_INVALID", "二要素認証コードが正しくありません。", nil)
		}
	}

	rawSessToken, csrfToken, err := c.createSessionForUser(ctx, u, ip, ua)
	if err != nil {
		return nil, "", "", err
	}
	c.RecordAudit(ctx, "user", &u.ID, u.Username, nil, "auth.login", "user", u.ID, ip, nil)
	return u, rawSessToken, csrfToken, nil
}

func (c *Container) BeginTOTPSetup(ctx context.Context, userID string) (secret string, otpauthURI string, err error) {
	u, err := c.Store.Users().GetByID(ctx, userID)
	if err != nil {
		return "", "", domain.ErrNotFound("ユーザー")
	}
	if u.TOTPEnabled {
		return "", "", domain.ErrConflict("TOTP_ALREADY_ENABLED", "再設定するには現在の二要素認証を先に無効化してください。", nil)
	}
	secret, err = security.GenerateTOTPSecret()
	if err != nil {
		return "", "", err
	}
	enc, err := c.Cipher.Encrypt(secret)
	if err != nil {
		return "", "", err
	}
	u.TOTPSecretEnc = enc
	if err := c.Store.Users().Update(ctx, u); err != nil {
		return "", "", err
	}
	return secret, security.BuildTOTPAuthURI("Proxpanel", u.Email, secret), nil
}

func (c *Container) EnableTOTP(ctx context.Context, userID, code string) (*domain.User, error) {
	u, err := c.Store.Users().GetByID(ctx, userID)
	if err != nil {
		return nil, domain.ErrNotFound("ユーザー")
	}
	if u.TOTPSecretEnc == "" {
		return nil, domain.ErrValidation("先に TOTP セットアップを開始してください。", nil)
	}
	secret, err := c.Cipher.Decrypt(u.TOTPSecretEnc)
	if err != nil || !security.VerifyTOTPCode(secret, code, domain.NowUTC()) {
		return nil, domain.ErrValidation("確認用の6桁コードが正しくありません。", nil)
	}
	u.TOTPEnabled = true
	if err := c.Store.Users().Update(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

func (c *Container) DisableTOTP(ctx context.Context, userID, password string) (*domain.User, error) {
	u, err := c.Store.Users().GetByID(ctx, userID)
	if err != nil {
		return nil, domain.ErrNotFound("ユーザー")
	}
	if !security.VerifyPassword(password, u.PasswordHash) {
		return nil, domain.ErrUnauthorized("現在のパスワードが正しくありません。")
	}
	u.TOTPEnabled = false
	u.TOTPSecretEnc = ""
	if err := c.Store.Users().Update(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

func (c *Container) createSessionForUser(ctx context.Context, user *domain.User, ip, ua string) (rawToken string, csrf string, err error) {
	rawToken, _, hash, err := security.GenerateRandomToken("pxp_sess_", 32)
	if err != nil {
		return "", "", err
	}
	csrf, _, _, err = security.GenerateRandomToken("", 16)
	if err != nil {
		return "", "", err
	}
	sess := &domain.Session{
		UserID:    user.ID,
		TokenHash: hash,
		CSRFToken: csrf,
		IPAddress: ip,
		UserAgent: ua,
		ExpiresAt: domain.NowUTC().Add(7 * 24 * time.Hour),
	}
	// Password verification happens outside the write transaction. A concurrent
	// credential change must also invalidate a login still in progress.
	err = c.Store.WithTx(ctx, func(tx repository.Store) error {
		current, err := tx.Users().GetByID(ctx, user.ID)
		if err != nil {
			return err
		}
		if !current.IsActive || !current.UpdatedAt.Equal(user.UpdatedAt) {
			return domain.ErrUnauthorized("アカウント情報が変更されました。再ログインしてください。")
		}
		return tx.Sessions().Create(ctx, sess)
	})
	if err != nil {
		return "", "", err
	}
	return rawToken, csrf, nil
}

func (c *Container) AuthenticateClientToken(ctx context.Context, rawToken string) (*domain.User, *domain.Session, error) {
	trimmed := strings.TrimSpace(rawToken)
	if trimmed == "" {
		return nil, nil, domain.ErrUnauthorized("ログインが必要です。")
	}
	hash := security.SHA256Hex(trimmed)
	if strings.HasPrefix(trimmed, "pxp_pat_") {
		_, u, err := c.Store.Sessions().GetUserByPATHash(ctx, hash)
		if err != nil || !u.IsActive {
			return nil, nil, domain.ErrUnauthorized("アクセストークンが無効です。")
		}
		return u, nil, nil
	}
	sess, u, err := c.Store.Sessions().GetByTokenHash(ctx, hash)
	if err != nil || !u.IsActive {
		return nil, nil, domain.ErrUnauthorized("セッションの有効期限が切れています。再ログインしてください。")
	}
	return u, sess, nil
}

func (c *Container) Logout(ctx context.Context, rawToken string) error {
	if rawToken == "" {
		return nil
	}
	return c.Store.Sessions().DeleteByTokenHash(ctx, security.SHA256Hex(rawToken))
}

func (c *Container) CreatePAT(ctx context.Context, userID, name string) (*domain.PersonalAccessToken, string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, "", domain.ErrValidation("トークン名を入力してください。", nil)
	}
	plain, prefix, hash, err := security.GenerateRandomToken("pxp_pat_", 24)
	if err != nil {
		return nil, "", err
	}
	pat := &domain.PersonalAccessToken{
		UserID:      userID,
		Name:        name,
		TokenPrefix: prefix,
		TokenHash:   hash,
	}
	if err := c.Store.Sessions().CreatePAT(ctx, pat); err != nil {
		return nil, "", err
	}
	return pat, plain, nil
}

type CreateUserInput struct {
	Email       string  `json:"email"`
	Username    string  `json:"username"`
	DisplayName string  `json:"display_name"`
	Password    string  `json:"password"`
	GlobalRole  string  `json:"global_role"`
	ExternalID  *string `json:"external_id,omitempty"`
}

func (c *Container) CreateUser(ctx context.Context, in CreateUserInput) (*domain.User, string, error) {
	email := strings.ToLower(strings.TrimSpace(in.Email))
	username := strings.ToLower(strings.TrimSpace(in.Username))
	if !strings.Contains(email, "@") || len(email) < 5 {
		return nil, "", domain.ErrValidation("有効なメールアドレスを入力してください。", nil)
	}
	if !usernameValidRe.MatchString(username) {
		return nil, "", domain.ErrValidation("ユーザー名は2〜32文字の半角英小文字・数字・ハイフン・アンダースコアで指定してください。", nil)
	}
	display := strings.TrimSpace(in.DisplayName)
	if display == "" {
		display = username
	}
	role := in.GlobalRole
	if role != domain.GlobalRoleAdmin {
		role = domain.GlobalRoleUser
	}

	generatedPassword := ""
	pw := in.Password
	if strings.TrimSpace(pw) == "" {
		gen, _, _, err := security.GenerateRandomToken("", 10)
		if err != nil {
			return nil, "", err
		}
		pw = gen
		generatedPassword = gen
	} else if len(pw) < 8 {
		return nil, "", domain.ErrValidation("パスワードは8文字以上で設定してください。", nil)
	}

	pwHash, err := security.HashPassword(pw)
	if err != nil {
		return nil, "", err
	}

	u := &domain.User{
		Email:        email,
		Username:     username,
		DisplayName:  display,
		PasswordHash: pwHash,
		GlobalRole:   role,
		ExternalID:   in.ExternalID,
		IsActive:     true,
	}
	if err := c.Store.Users().Create(ctx, u); err != nil {
		return nil, "", err
	}
	return u, generatedPassword, nil
}

type UpdateUserInput struct {
	DisplayName *string `json:"display_name,omitempty"`
	GlobalRole  *string `json:"global_role,omitempty"`
	Password    *string `json:"password,omitempty"`
	IsActive    *bool   `json:"is_active,omitempty"`
}

func (c *Container) ChangePassword(ctx context.Context, userID, currentPassword, newPassword string) (*domain.User, error) {
	u, err := c.Store.Users().GetByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !u.IsActive || !security.VerifyPassword(currentPassword, u.PasswordHash) {
		return nil, domain.ErrUnauthorized("現在のパスワードが正しくありません。")
	}
	if strings.TrimSpace(newPassword) == "" {
		return nil, domain.ErrValidation("新しいパスワードを入力してください。", nil)
	}
	return c.updateUser(ctx, u, UpdateUserInput{Password: &newPassword})
}

func (c *Container) UpdateUser(ctx context.Context, targetUserID string, in UpdateUserInput) (*domain.User, error) {
	u, err := c.Store.Users().GetByID(ctx, targetUserID)
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			return nil, domain.ErrNotFound("ユーザー")
		}
		return nil, err
	}
	return c.updateUser(ctx, u, in)
}

func (c *Container) updateUser(ctx context.Context, u *domain.User, in UpdateUserInput) (*domain.User, error) {
	if in.DisplayName != nil && strings.TrimSpace(*in.DisplayName) != "" {
		u.DisplayName = strings.TrimSpace(*in.DisplayName)
	}
	if in.GlobalRole != nil && (*in.GlobalRole == domain.GlobalRoleAdmin || *in.GlobalRole == domain.GlobalRoleUser) {
		u.GlobalRole = *in.GlobalRole
	}
	if in.IsActive != nil {
		u.IsActive = *in.IsActive
	}
	if in.Password != nil && strings.TrimSpace(*in.Password) != "" {
		if len(*in.Password) < 8 {
			return nil, domain.ErrValidation("パスワードは8文字以上で設定してください。", nil)
		}
		h, err := security.HashPassword(*in.Password)
		if err != nil {
			return nil, err
		}
		u.PasswordHash = h
	}
	if err := c.Store.Users().Update(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

// AuthorizeServer checks whether user holds requiredPerm on serverID and returns the Server with resolved user permissions.
func (c *Container) AuthorizeServer(ctx context.Context, user *domain.User, serverID, requiredPerm string) (*domain.Server, error) {
	srv, err := c.Store.Servers().GetByID(ctx, serverID)
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			return nil, domain.ErrNotFound("サーバー")
		}
		return nil, err
	}

	var perms []string
	if user.GlobalRole == domain.GlobalRoleAdmin || srv.OwnerID == user.ID {
		perms = domain.AllServerPermissions()
	} else {
		mem, err := c.Store.Servers().GetMember(ctx, srv.ID, user.ID)
		if err != nil {
			return nil, domain.ErrForbidden("このサーバーへのアクセス権限がありません。")
		}
		perms = mem.Permissions
	}
	srv.Permissions = perms

	if requiredPerm != "" {
		has := false
		for _, p := range perms {
			if p == requiredPerm {
				has = true
				break
			}
		}
		if !has {
			return nil, domain.ErrForbidden("この操作に必要なサーバー権限がありません: " + requiredPerm)
		}
	}

	// Non-admin users cannot perform mutating operations on a suspended server.
	if srv.IsSuspended && user.GlobalRole != domain.GlobalRoleAdmin &&
		requiredPerm != "" && requiredPerm != domain.PermServerView && requiredPerm != domain.PermConsoleRead && requiredPerm != domain.PermFilesRead {
		return nil, domain.ErrSuspended(srv.SuspendReason)
	}

	return srv, nil
}

// EnsureNotLastAdmin prevents deleting or demoting the only active administrator.
func (c *Container) EnsureNotLastAdmin(ctx context.Context, targetUserID string) error {
	users, err := c.Store.Users().List(ctx)
	if err != nil {
		return err
	}
	activeAdmins := 0
	targetIsAdmin := false
	for _, u := range users {
		if u.IsActive && u.GlobalRole == domain.GlobalRoleAdmin {
			activeAdmins++
			if u.ID == targetUserID {
				targetIsAdmin = true
			}
		}
	}
	if targetIsAdmin && activeAdmins <= 1 {
		return domain.ErrConflict("LAST_ADMIN_PROTECTED", "最後の有効な管理者アカウントは削除・降格できません。", nil)
	}
	return nil
}
