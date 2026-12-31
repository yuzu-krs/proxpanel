package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/service"
	"github.com/yuzu-krs/proxpanel/internal/webui"
)

type Server struct {
	svc        *service.Container
	loginLimit *rateLimiter
	apiLimit   *rateLimiter
	extLimit   *rateLimiter
}

func NewRouter(svc *service.Container) http.Handler {
	s := &Server{
		svc:        svc,
		loginLimit: newRateLimiter(20, time.Minute),
		apiLimit:   newRateLimiter(300, time.Minute),
		extLimit:   newRateLimiter(600, time.Minute),
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(securityHeadersMiddleware)

	// Health check
	r.Get("/api/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "all_in_one": svc.Cfg.AllInOne})
	})

	// 1. Client API (/api/v1)
	r.Route("/api/v1", func(v1 chi.Router) {
		v1.Use(http.NewCrossOriginProtection().Handler)
		v1.Get("/setup/status", s.handleSetupStatus)
		v1.Post("/setup/initialize", s.handleSetupInitialize)
		v1.Post("/auth/login", s.handleLogin)

		v1.Group(func(authed chi.Router) {
			authed.Use(s.requireClientAuth)

			authed.Post("/auth/logout", s.handleLogout)
			authed.Get("/auth/me", s.handleMe)
			authed.Group(func(account chi.Router) {
				account.Use(requireSession)
				account.Post("/auth/password", s.handleChangePassword)
				account.Post("/auth/totp/setup", s.handleSetupTOTP)
				account.Post("/auth/totp/enable", s.handleEnableTOTP)
				account.Post("/auth/totp/disable", s.handleDisableTOTP)
				account.Get("/auth/tokens", s.handleListPATs)
				account.Post("/auth/tokens", s.handleCreatePAT)
				account.Delete("/auth/tokens/{tokenID}", s.handleDeletePAT)
			})

			authed.Get("/proxlane/overview", s.handleGetProxlaneOverview)
			authed.Get("/templates", s.handleListTemplates)

			// Servers & per-server operations
			authed.Get("/servers", s.handleListServers)
			authed.With(s.requireAdmin).Post("/servers", s.handleCreateServer)
			authed.Route("/servers/{serverID}", func(sr chi.Router) {
				sr.Get("/", s.handleGetServer)
				sr.Patch("/", s.handleUpdateServerSettings)
				sr.With(s.requireAdmin).Patch("/resources", s.handleUpdateServerResources)
				sr.Post("/reinstall", s.handleReinstallServer)
				sr.With(s.requireAdmin).Post("/suspend", s.handleSuspendServer)
				sr.With(s.requireAdmin).Post("/unsuspend", s.handleUnsuspendServer)
				sr.With(s.requireAdmin).Delete("/", s.handleDeleteServer)

				sr.Post("/power", s.handlePowerServer)
				sr.Post("/command", s.handleSendCommand)
				sr.Put("/ports/{portID}/tunnel", s.handleUpdatePortTunnel)
				sr.Get("/ws", s.handleServerWebSocket)

				// File manager
				sr.Get("/files/list", s.handleListFiles)
				sr.Get("/files/content", s.handleReadFileContent)
				sr.Put("/files/content", s.handleWriteFileContent)
				sr.Post("/files/upload", s.handleUploadFile)
				sr.Get("/files/download", s.handleDownloadFile)
				sr.Post("/files/mutate", s.handleMutateFile)
				sr.Post("/files/compress", s.handleCompressFiles)
				sr.Post("/files/decompress", s.handleDecompressArchive)

				// Backups
				sr.Get("/backups", s.handleListBackups)
				sr.Post("/backups", s.handleCreateBackup)
				sr.Post("/backups/{backupID}/restore", s.handleRestoreBackup)
				sr.Patch("/backups/{backupID}", s.handleToggleBackupLock)
				sr.Delete("/backups/{backupID}", s.handleDeleteBackup)

				// Sub-users
				sr.Get("/members", s.handleListServerMembers)
				sr.Post("/members", s.handleUpsertServerMember)
				sr.Delete("/members/{userID}", s.handleDeleteServerMember)

				// Schedules (Cron automation)
				sr.Get("/schedules", s.handleListSchedules)
				sr.Post("/schedules", s.handleCreateSchedule)
				sr.Put("/schedules/{scheduleID}", s.handleUpdateSchedule)
				sr.Post("/schedules/{scheduleID}/run", s.handleRunSchedule)
				sr.Delete("/schedules/{scheduleID}", s.handleDeleteSchedule)
			})

			// Admin-only endpoints
			authed.Route("/admin", func(adm chi.Router) {
				adm.Use(s.requireAdmin)

				adm.Get("/startup", s.handleGetStartup)
				adm.With(requireSession).Put("/startup", s.handleSetStartup)

				adm.Put("/proxlane/token", s.handleSetProxlaneToken)
				adm.Delete("/proxlane/token", s.handleUnlinkProxlaneToken)
				adm.Post("/proxlane/sync", s.handleSyncProxlane)
				adm.Post("/proxlane/doctor", s.handleRunProxlaneDoctor)
				adm.Put("/proxlane/external-tunnel", s.handleUpdateExternalAPITunnel)
				adm.Post("/proxlane/endpoints", s.handleReserveProxlaneEndpoint)
				adm.Delete("/proxlane/endpoints/{endpointID}", s.handleDeleteProxlaneEndpoint)

				adm.Get("/users", s.handleAdminListUsers)
				adm.Post("/users", s.handleAdminCreateUser)
				adm.Patch("/users/{userID}", s.handleAdminUpdateUser)
				adm.Delete("/users/{userID}", s.handleAdminDeleteUser)

				adm.Get("/nodes", s.handleAdminListNodes)
				adm.Post("/nodes", s.handleAdminCreateNode)
				adm.Delete("/nodes/{nodeID}", s.handleAdminDeleteNode)

				adm.Post("/templates", s.handleAdminImportTemplate)
				adm.Delete("/templates/{templateID}", s.handleAdminDeleteTemplate)

				adm.Get("/external-keys", s.handleAdminListExternalKeys)
				adm.Post("/external-keys", s.handleAdminCreateExternalKey)
				adm.Post("/external-keys/{keyID}/revoke", s.handleAdminRevokeExternalKey)
				adm.Delete("/external-keys/{keyID}", s.handleAdminDeleteExternalKey)

				adm.Get("/webhooks", s.handleAdminListWebhooks)
				adm.Post("/webhooks", s.handleAdminCreateWebhook)
				adm.Delete("/webhooks/{webhookID}", s.handleAdminDeleteWebhook)
				adm.Get("/webhooks/deliveries", s.handleAdminListWebhookDeliveries)

				adm.Get("/notifications/discord", s.handleAdminGetDiscordNotifications)
				adm.Put("/notifications/discord", s.handleAdminUpdateDiscordNotifications)
				adm.Post("/notifications/discord/test", s.handleAdminTestDiscordNotifications)

				adm.Get("/audit-logs", s.handleAdminListAuditLogs)
			})
		})
	})

	// 2. External Provisioning API (/api/external/v1) for Billing & Storefront Sites
	s.mountExternalAPIRoutes(r)

	// 3. Internal Agent RPC (/internal/agent/v1) for remote multi-node agents
	r.Route("/internal/agent/v1", func(ag chi.Router) {
		ag.Post("/enroll", s.handleAgentEnroll)
		ag.Post("/events", s.handleAgentEventsPush)
	})

	// Embedded React SPA
	r.Handle("/*", webui.SPAHandler())
	return r
}

// NewExternalOnlyRouter creates an isolated HTTP handler exposing ONLY /api/external/v1/* (no Web UI, no Admin/Client login).
// This listener is safely publishable via `proxlane http` without exposing the management panel.
func NewExternalOnlyRouter(svc *service.Container) http.Handler {
	s := &Server{
		svc:      svc,
		extLimit: newRateLimiter(600, time.Minute),
	}
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(securityHeadersMiddleware)

	r.Get("/api/external/v1/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "surface": "external_api_only"})
	})
	s.mountExternalAPIRoutes(r)

	r.NotFound(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]any{
			"error": map[string]any{
				"code":    "EXTERNAL_API_ONLY",
				"message": "This endpoint exposes only the Proxpanel External Provisioning API (/api/external/v1).",
			},
		})
	})
	return r
}

func (s *Server) mountExternalAPIRoutes(r chi.Router) {
	r.Route("/api/external/v1", func(ext chi.Router) {
		ext.Get("/capacity", s.withExternalScope(domain.ScopeCatalogRead, s.handleExtCapacity))
		ext.Get("/templates", s.withExternalScope(domain.ScopeCatalogRead, s.handleExtTemplates))

		ext.Get("/users", s.withExternalScope(domain.ScopeUsersRead, s.handleExtListUsers))
		ext.Post("/users", s.withExternalScope(domain.ScopeUsersWrite, s.handleExtCreateUser))
		ext.Get("/users/{userID}", s.withExternalScope(domain.ScopeUsersRead, s.handleExtGetUser))
		ext.Get("/users/by-external-id/{externalID}", s.withExternalScope(domain.ScopeUsersRead, s.handleExtGetUserByExternalID))

		ext.Get("/servers", s.withExternalScope(domain.ScopeServersRead, s.handleExtListServers))
		ext.Post("/servers", s.withExternalScope(domain.ScopeServersWrite, s.handleExtCreateServer))
		ext.Get("/servers/{serverID}", s.withExternalScope(domain.ScopeServersRead, s.handleExtGetServer))
		ext.Get("/servers/by-external-id/{externalID}", s.withExternalScope(domain.ScopeServersRead, s.handleExtGetServerByExternalID))
		ext.Patch("/servers/{serverID}/build", s.withExternalScope(domain.ScopeServersWrite, s.handleExtUpdateServerBuild))
		ext.Post("/servers/{serverID}/power", s.withExternalScope(domain.ScopeServersPower, s.handleExtPowerServer))
		ext.Post("/servers/{serverID}/suspend", s.withExternalScope(domain.ScopeServersSuspend, s.handleExtSuspendServer))
		ext.Post("/servers/{serverID}/unsuspend", s.withExternalScope(domain.ScopeServersSuspend, s.handleExtUnsuspendServer))
		ext.Delete("/servers/{serverID}", s.withExternalScope(domain.ScopeServersWrite, s.handleExtDeleteServer))
	})
}

func securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Proxpanel-UI-Build", webui.BuildHash())
		next.ServeHTTP(w, r)
	})
}

func (s *Server) extractClientToken(r *http.Request) string {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	if ck, err := r.Cookie(sessionCookie); err == nil && ck.Value != "" {
		return ck.Value
	}
	return ""
}

func (s *Server) requireClientAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := s.extractClientToken(r)
		u, sess, err := s.svc.AuthenticateClientToken(r.Context(), raw)
		if err != nil {
			writeError(w, err)
			return
		}
		ok, rem := s.apiLimit.Allow("u:" + u.ID)
		w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(rem))
		if !ok {
			writeError(w, domain.NewError(429, "RATE_LIMITED", "リクエスト回数が上限を超えました。しばらく待ってから再試行してください。", nil))
			return
		}
		next.ServeHTTP(w, r.WithContext(withUserCtx(r.Context(), u, sess)))
	})
}

func requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Context().Value(ctxKeySession) == nil {
			writeError(w, domain.ErrForbidden("この操作にはログインセッションが必要です。"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u := currentUser(r)
		if u == nil || u.GlobalRole != domain.GlobalRoleAdmin {
			writeError(w, domain.ErrForbidden("この操作には管理者権限が必要です。"))
			return
		}
		next.ServeHTTP(w, r)
	})
}
