package api

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/service"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	isSecure := r.TLS != nil || strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecure,
		MaxAge:   7 * 24 * 3600,
	})
}

func clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (s *Server) handleSetupStatus(w http.ResponseWriter, r *http.Request) {
	done, err := s.svc.IsSetupCompleted(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"setup_completed":      done,
		"proxlane_cli_version": s.svc.Cfg.ProxlaneCLIVersion,
		"runtime_name":         s.svc.Cfg.RuntimeName,
		"mock_proxlane":        s.svc.Cfg.MockProxlane,
	})
}

func (s *Server) handleSetupInitialize(w http.ResponseWriter, r *http.Request) {
	var in service.SetupInitInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	u, sessToken, csrf, err := s.svc.InitializeSetup(r.Context(), in, clientIP(r), r.UserAgent())
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.InitLoginStartup(r.Context())
	setSessionCookie(w, r, sessToken)
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":       u,
		"csrf_token": csrf,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if ok, _ := s.loginLimit.Allow("login:" + ip); !ok {
		writeError(w, domain.NewError(429, "RATE_LIMITED", "ログイン試行回数が多すぎます。1分後に再試行してください。", nil))
		return
	}
	var req struct {
		Identifier string `json:"identifier"`
		Password   string `json:"password"`
		TOTPCode   string `json:"totp_code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	u, sessToken, csrf, err := s.svc.Login(r.Context(), req.Identifier, req.Password, req.TOTPCode, ip, r.UserAgent())
	if err != nil {
		writeError(w, err)
		return
	}
	setSessionCookie(w, r, sessToken)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":       u,
		"csrf_token": csrf,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	_ = s.svc.Logout(r.Context(), s.extractClientToken(r))
	clearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"user": currentUser(r)})
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	if ok, _ := s.loginLimit.Allow("change-password:" + u.ID); !ok {
		writeError(w, domain.NewError(429, "RATE_LIMITED", "パスワードの変更試行回数が上限に達しました。", nil))
		return
	}
	var req struct {
		CurrentPassword string `json:"current_password"`
		NewPassword     string `json:"new_password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.ChangePassword(r.Context(), u.ID, req.CurrentPassword, req.NewPassword)
	if err != nil {
		writeError(w, err)
		return
	}
	clearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (s *Server) handleListPATs(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Sessions().ListPATsByUser(r.Context(), currentUser(r).ID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleCreatePAT(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	pat, plain, err := s.svc.CreatePAT(r.Context(), u.ID, req.Name)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "pat.create", "pat", pat.ID, clientIP(r), nil)
	writeJSON(w, http.StatusCreated, map[string]any{"token": pat, "plain_token": plain})
}

func (s *Server) handleDeletePAT(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "tokenID")
	if err := s.svc.Store.Sessions().DeletePAT(r.Context(), id, currentUser(r).ID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleGetProxlaneOverview(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	ov, err := s.svc.GetProxlaneOverview(r.Context(), u.GlobalRole == domain.GlobalRoleAdmin)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) handleSetProxlaneToken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	ov, err := s.svc.SetProxlaneToken(r.Context(), req.Token)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "proxlane.token_set", "proxlane", "default", clientIP(r), map[string]any{"plan": ov.PlanName})
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) handleUnlinkProxlaneToken(w http.ResponseWriter, r *http.Request) {
	if err := s.svc.UnlinkProxlaneToken(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "proxlane.token_unlink", "proxlane", "default", clientIP(r), nil)
	ov, _ := s.svc.GetProxlaneOverview(r.Context(), true)
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) handleSyncProxlane(w http.ResponseWriter, r *http.Request) {
	ov, err := s.svc.SyncProxlaneOverview(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) handleRunProxlaneDoctor(w http.ResponseWriter, r *http.Request) {
	rep, err := s.svc.RunProxlaneDoctor(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleUpdateExternalAPITunnel(w http.ResponseWriter, r *http.Request) {
	var in service.UpdateExternalAPITunnelInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	tun, err := s.svc.UpdateExternalAPITunnel(r.Context(), in)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "proxlane.external_api_tunnel", "proxlane", "external_api", clientIP(r), map[string]any{
		"enabled":    tun.Enabled,
		"surface":    tun.TargetSurface,
		"mode":       tun.AssignmentMode,
		"expires_in": tun.ExpiresIn,
	})
	ov, _ := s.svc.GetProxlaneOverview(r.Context(), true)
	writeJSON(w, http.StatusOK, map[string]any{
		"external_api_tunnel": tun,
		"overview":            ov,
	})
}

func (s *Server) handleReserveProxlaneEndpoint(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Protocol  string `json:"protocol"`
		Subdomain string `json:"subdomain"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	ep, err := s.svc.ReserveProxlaneEndpoint(r.Context(), req.Protocol, req.Subdomain)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "proxlane.endpoint_reserve", "endpoint", ep.ID, clientIP(r), map[string]any{"host": ep.PublicHost, "port": ep.RemotePort})
	writeJSON(w, http.StatusCreated, ep)
}

func (s *Server) handleDeleteProxlaneEndpoint(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "endpointID")
	if err := s.svc.DeleteProxlaneEndpoint(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleListTemplates(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Templates().List(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	for i := range list {
		var spec template.Spec
		if json.Unmarshal([]byte(list[i].ParsedSpecJSON), &spec) == nil {
			list[i].Spec = spec
		}
		if currentUser(r).GlobalRole != domain.GlobalRoleAdmin {
			list[i].RawYAML = ""
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleAdminImportTemplate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		YAML string `json:"yaml"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	tmpl, err := s.svc.ImportCustomTemplate(r.Context(), req.YAML)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "template.import", "template", tmpl.ID, clientIP(r), map[string]any{"slug": tmpl.Slug})
	writeJSON(w, http.StatusCreated, tmpl)
}

func (s *Server) handleAdminDeleteTemplate(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "templateID")
	tmpl, err := s.svc.Store.Templates().GetByID(r.Context(), id)
	if err != nil {
		writeError(w, domain.ErrNotFound("テンプレート"))
		return
	}
	if tmpl.SourceType == "official" {
		writeError(w, domain.ErrConflict("OFFICIAL_TEMPLATE_PROTECTED", "公式同梱テンプレートは削除できません。", nil))
		return
	}
	if err := s.svc.Store.Templates().Delete(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Server Handlers ---

func (s *Server) handleListServers(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	var list []domain.Server
	var err error
	if u.GlobalRole == domain.GlobalRoleAdmin {
		list, err = s.svc.Store.Servers().ListAll(r.Context())
	} else {
		list, err = s.svc.Store.Servers().ListAccessibleByUser(r.Context(), u.ID)
	}
	if err != nil {
		writeError(w, err)
		return
	}
	for i := range list {
		_, stats, _ := s.svc.Gateway.GetConsoleBacklog(r.Context(), list[i].NodeID, list[i].ID)
		list[i].Stats = stats
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleCreateServer(w http.ResponseWriter, r *http.Request) {
	var in service.CreateServerInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	if strings.TrimSpace(in.OwnerUserID) == "" {
		in.OwnerUserID = u.ID
	}
	srv, err := s.svc.CreateServer(r.Context(), in)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "server.create", "server", srv.ID, clientIP(r), map[string]any{"name": srv.Name, "template": srv.TemplateSlug})
	writeJSON(w, http.StatusCreated, srv)
}

func (s *Server) handleGetServer(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermServerView)
	if err != nil {
		writeError(w, err)
		return
	}
	_, stats, _ := s.svc.Gateway.GetConsoleBacklog(r.Context(), srv.NodeID, srv.ID)
	srv.Stats = stats
	writeJSON(w, http.StatusOK, srv)
}

func (s *Server) handleUpdateServerSettings(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSettingsManage); err != nil {
		writeError(w, err)
		return
	}
	var in service.UpdateServerSettingsInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.UpdateServerSettings(r.Context(), srvID, in, u.GlobalRole == domain.GlobalRoleAdmin)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.settings_update", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleUpdateServerResources(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	var in service.UpdateServerBuildInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.UpdateServerBuild(r.Context(), srvID, in)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.resources_update", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleReinstallServer(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSettingsManage); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.ReinstallServer(r.Context(), srvID)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.reinstall", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleSuspendServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	var req struct {
		Reason string `json:"reason"`
	}
	_ = decodeJSON(r, &req)
	updated, err := s.svc.SuspendServer(r.Context(), srvID, req.Reason)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.suspend", "server", srvID, clientIP(r), map[string]any{"reason": req.Reason})
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleUnsuspendServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	var req struct {
		AutoStart bool `json:"auto_start"`
	}
	_ = decodeJSON(r, &req)
	updated, err := s.svc.UnsuspendServer(r.Context(), srvID, req.AutoStart)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.unsuspend", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	if err := s.svc.DeleteServer(r.Context(), srvID); err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "server.delete", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handlePowerServer(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermPowerManage); err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.PowerServer(r.Context(), srvID, req.Action); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.power."+req.Action, "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true})
}

func (s *Server) handleSendCommand(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermConsoleWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Command string `json:"command"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Gateway.SendCommand(r.Context(), srv.NodeID, srv.ID, req.Command); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "server.command", "server", srv.ID, clientIP(r), map[string]any{"command": req.Command})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleUpdatePortTunnel(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	portID := chi.URLParam(r, "portID")
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermTunnelManage); err != nil {
		writeError(w, err)
		return
	}
	var in service.UpdatePortTunnelInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.UpdateServerPortTunnel(r.Context(), srvID, portID, in)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "server.tunnel_update", "port", portID, clientIP(r), map[string]any{
		"enabled": in.TunnelEnabled,
		"mode":    in.AssignmentMode,
	})
	writeJSON(w, http.StatusOK, updated)
}

// --- Sub-users & Admin Management ---

func (s *Server) handleListServerMembers(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	if _, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), srvID, domain.PermSubusersManage); err != nil {
		writeError(w, err)
		return
	}
	list, err := s.svc.Store.Servers().ListMembers(r.Context(), srvID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleUpsertServerMember(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSubusersManage)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Identifier  string   `json:"identifier"`
		RolePreset  string   `json:"role_preset"`
		Permissions []string `json:"permissions"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	targetUser, err := s.svc.Store.Users().GetByEmailOrUsername(r.Context(), req.Identifier)
	if err != nil {
		writeError(w, domain.ErrNotFound("対象ユーザー"))
		return
	}
	if targetUser.ID == srv.OwnerID {
		writeError(w, domain.ErrValidation("サーバーオーナー自身はサブユーザーに追加できません。", nil))
		return
	}
	preset := req.RolePreset
	if preset == "" {
		preset = "operator"
	}
	perms := req.Permissions
	if preset != "custom" || len(perms) == 0 {
		perms = domain.PresetPermissions(preset)
	}
	for _, permission := range perms {
		if !slices.Contains(srv.Permissions, permission) {
			writeError(w, domain.ErrForbidden("自分が持つサーバー権限のみ付与できます。"))
			return
		}
	}
	mem := &domain.ServerMember{
		ServerID:    srv.ID,
		UserID:      targetUser.ID,
		RolePreset:  preset,
		Permissions: perms,
	}
	if err := s.svc.Store.Servers().UpsertMember(r.Context(), mem); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "server.member_upsert", "user", targetUser.ID, clientIP(r), map[string]any{"role": preset})
	list, _ := s.svc.Store.Servers().ListMembers(r.Context(), srv.ID)
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleDeleteServerMember(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	targetID := chi.URLParam(r, "userID")
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSubusersManage); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Store.Servers().DeleteMember(r.Context(), srvID, targetID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListUsers(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Users().List(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleAdminCreateUser(w http.ResponseWriter, r *http.Request) {
	var in service.CreateUserInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	created, genPw, err := s.svc.CreateUser(r.Context(), in)
	if err != nil {
		writeError(w, err)
		return
	}
	actor := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &actor.ID, actor.Username, nil, "admin.user_create", "user", created.ID, clientIP(r), map[string]any{"username": created.Username})
	writeJSON(w, http.StatusCreated, map[string]any{"user": created, "generated_password": genPw})
}

func (s *Server) handleAdminUpdateUser(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "userID")
	var in service.UpdateUserInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	if in.Password != nil && targetID == currentUser(r).ID {
		writeError(w, domain.ErrForbidden("自分のパスワードはアカウント設定から変更してください。"))
		return
	}
	if (in.GlobalRole != nil && *in.GlobalRole != domain.GlobalRoleAdmin) || (in.IsActive != nil && !*in.IsActive) {
		if err := s.svc.EnsureNotLastAdmin(r.Context(), targetID); err != nil {
			writeError(w, err)
			return
		}
	}
	updated, err := s.svc.UpdateUser(r.Context(), targetID, in)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (s *Server) handleAdminDeleteUser(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "userID")
	if targetID == currentUser(r).ID {
		writeError(w, domain.ErrValidation("自分自身のアカウントは削除できません。", nil))
		return
	}
	if err := s.svc.EnsureNotLastAdmin(r.Context(), targetID); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Store.Users().Delete(r.Context(), targetID); err != nil {
		writeError(w, domain.ErrConflict("USER_HAS_SERVERS", "所有サーバーが存在するユーザーは削除できません。先にサーバーのオーナー変更または削除を行ってください。", nil))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListNodes(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Nodes().List(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleAdminCreateNode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name          string `json:"name"`
		Address       string `json:"address"`
		MemoryTotalMB int    `json:"memory_total_mb"`
		DiskTotalMB   int    `json:"disk_total_mb"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	n, enrollToken, err := s.svc.CreateRemoteNode(r.Context(), req.Name, req.Address, req.MemoryTotalMB, req.DiskTotalMB)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"node":             n,
		"enrollment_token": enrollToken,
		"expires_in":       int((15 * time.Minute).Seconds()),
	})
}

func (s *Server) handleAdminDeleteNode(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "nodeID")
	n, err := s.svc.Store.Nodes().GetByID(r.Context(), id)
	if err != nil {
		writeError(w, domain.ErrNotFound("ノード"))
		return
	}
	if n.IsLocal {
		writeError(w, domain.ErrConflict("LOCAL_NODE_PROTECTED", "内蔵ローカルノードは削除できません。", nil))
		return
	}
	if err := s.svc.Store.Nodes().Delete(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListExternalKeys(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.APIKeys().List(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list, "available_scopes": domain.AllExternalScopes()})
}

func (s *Server) handleAdminCreateExternalKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name       string   `json:"name"`
		Scopes     []string `json:"scopes"`
		AllowedIPs []string `json:"allowed_ips"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	rec, plain, err := s.svc.CreateExternalAPIKey(r.Context(), req.Name, req.Scopes, req.AllowedIPs, &u.ID)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "external_key.create", "external_api_key", rec.ID, clientIP(r), map[string]any{"name": rec.Name})
	writeJSON(w, http.StatusCreated, map[string]any{"api_key": rec, "plain_key": plain})
}

func (s *Server) handleAdminRevokeExternalKey(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "keyID")
	if err := s.svc.Store.APIKeys().Revoke(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminDeleteExternalKey(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "keyID")
	if err := s.svc.Store.APIKeys().Delete(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListWebhooks(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Webhooks().ListEndpoints(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleAdminCreateWebhook(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name      string   `json:"name"`
		TargetURL string   `json:"target_url"`
		Events    []string `json:"events"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	ep, secret, err := s.svc.CreateWebhookEndpoint(r.Context(), req.Name, req.TargetURL, req.Events)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"webhook": ep, "signing_secret": secret})
}

func (s *Server) handleAdminDeleteWebhook(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "webhookID")
	if err := s.svc.Store.Webhooks().DeleteEndpoint(r.Context(), id); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminListWebhookDeliveries(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Webhooks().ListDeliveries(r.Context(), 50)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleAdminListAuditLogs(w http.ResponseWriter, r *http.Request) {
	var srvID *string
	if q := strings.TrimSpace(r.URL.Query().Get("server_id")); q != "" {
		srvID = &q
	}
	list, err := s.svc.Store.AuditLogs().List(r.Context(), srvID, 100)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

// --- TOTP 2FA Handlers ---

func (s *Server) handleSetupTOTP(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	secret, uri, err := s.svc.BeginTOTPSetup(r.Context(), u.ID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"secret":      secret,
		"otpauth_uri": uri,
	})
}

func (s *Server) handleEnableTOTP(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	var req struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.EnableTOTP(r.Context(), u.ID, req.Code)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "auth.totp_enable", "user", u.ID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (s *Server) handleDisableTOTP(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	var req struct {
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	updated, err := s.svc.DisableTOTP(r.Context(), u.ID, req.Password)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "auth.totp_disable", "user", u.ID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

// --- Server Schedule Handlers ---

func (s *Server) handleListSchedules(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	if _, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), srvID, domain.PermSettingsManage); err != nil {
		writeError(w, err)
		return
	}
	list, err := s.svc.Store.Schedules().ListByServer(r.Context(), srvID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleCreateSchedule(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSettingsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	var in service.UpsertScheduleInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	sc, err := s.svc.CreateSchedule(r.Context(), srvID, in, srv.Permissions)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "schedule.create", "schedule", sc.ID, clientIP(r), map[string]any{"name": sc.Name})
	writeJSON(w, http.StatusCreated, sc)
}

func (s *Server) handleUpdateSchedule(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	scID := chi.URLParam(r, "scheduleID")
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSettingsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	var in service.UpsertScheduleInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	sc, err := s.svc.UpdateSchedule(r.Context(), srvID, scID, in, srv.Permissions)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, sc)
}

func (s *Server) handleRunSchedule(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	scID := chi.URLParam(r, "scheduleID")
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermPowerManage)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.RunSchedule(r.Context(), srvID, scID, srv.Permissions); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srvID, "schedule.run", "schedule", scID, clientIP(r), nil)
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true})
}

func (s *Server) handleDeleteSchedule(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	scID := chi.URLParam(r, "scheduleID")
	u := currentUser(r)
	if _, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermSettingsManage); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.DeleteSchedule(r.Context(), srvID, scID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Admin Discord Notification Settings ---

func (s *Server) handleAdminGetDiscordNotifications(w http.ResponseWriter, r *http.Request) {
	view, err := s.svc.GetDiscordNotifications(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

func (s *Server) handleAdminUpdateDiscordNotifications(w http.ResponseWriter, r *http.Request) {
	var in service.UpdateDiscordNotificationsInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	view, err := s.svc.SaveDiscordNotifications(r.Context(), in)
	if err != nil {
		writeError(w, err)
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "settings.discord_update", "settings", "discord", clientIP(r), map[string]any{"enabled": in.Enabled})
	writeJSON(w, http.StatusOK, view)
}

func (s *Server) handleAdminTestDiscordNotifications(w http.ResponseWriter, r *http.Request) {
	if err := s.svc.SendDiscordTestNotification(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

var _ = context.Background
