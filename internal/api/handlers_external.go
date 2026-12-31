package api

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/service"
	"github.com/yuzu-krs/proxpanel/internal/template"
)

func (s *Server) withExternalScope(scope string, fn http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		rawToken := ""
		if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
			rawToken = strings.TrimSpace(auth[7:])
		}
		ip := clientIP(r)
		ak, err := s.svc.AuthenticateExternalKey(r.Context(), rawToken, ip, scope)
		if err != nil {
			writeError(w, err)
			return
		}
		ok, rem := s.extLimit.Allow("ext:" + ak.ID)
		w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(rem))
		if !ok {
			writeError(w, domain.NewError(429, "RATE_LIMITED", "外部APIレート制限に達しました。", nil))
			return
		}
		ctx := context.WithValue(r.Context(), ctxKeyExternalAK, ak)
		fn(w, r.WithContext(ctx))
	}
}

// runIdempotent wraps POST external API handlers with 24h Idempotency-Key deduplication.
func (s *Server) runIdempotent(w http.ResponseWriter, r *http.Request, execFn func(rawBody []byte) (int, any, error)) {
	ak := currentExternalKey(r)
	rawBody, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBytes))
	_ = r.Body.Close()
	if err != nil {
		writeError(w, domain.ErrValidation("リクエストボディの読み取りに失敗しました。", nil))
		return
	}

	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	rec, err := s.svc.BeginIdempotentRequest(r.Context(), ak.ID, idemKey, r.Method, r.URL.Path, rawBody)
	if err != nil {
		writeError(w, err)
		return
	}
	if rec != nil && rec.ResponseStatus != 0 {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Idempotent-Replayed", "true")
		w.WriteHeader(rec.ResponseStatus)
		_, _ = w.Write([]byte(rec.ResponseBodyJSON))
		return
	}

	status, payload, execErr := execFn(rawBody)
	if execErr != nil {
		status, payload = errorResponse(execErr)
	}
	respBytes, err := json.Marshal(payload)
	if err != nil {
		writeError(w, err)
		return
	}
	if rec != nil {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if err := s.svc.CompleteIdempotentRequest(ctx, rec, status, respBytes); err != nil {
			writeError(w, err)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(respBytes)
}

func (s *Server) handleExtCapacity(w http.ResponseWriter, r *http.Request) {
	ov, err := s.svc.GetProxlaneOverview(r.Context(), false)
	if err != nil {
		writeError(w, err)
		return
	}
	nodes, _ := s.svc.Store.Nodes().List(r.Context())
	servers, _ := s.svc.Store.Servers().ListAll(r.Context())

	memByNode := map[string]int{}
	diskByNode := map[string]int{}
	for _, srv := range servers {
		memByNode[srv.NodeID] += srv.MemoryLimitMB
		diskByNode[srv.NodeID] += srv.DiskLimitMB
	}
	nodeOut := make([]map[string]any, 0, len(nodes))
	for _, n := range nodes {
		nodeOut = append(nodeOut, map[string]any{
			"node_id":             n.ID,
			"name":                n.Name,
			"status":              n.Status,
			"memory_allocated_mb": memByNode[n.ID],
			"memory_total_mb":     n.MemoryTotalMB,
			"disk_allocated_mb":   diskByNode[n.ID],
			"disk_total_mb":       n.DiskTotalMB,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"proxlane": map[string]any{
			"plan":        ov.PlanName,
			"udp_allowed": ov.UDPAllowed,
			"concurrent_tunnels": map[string]any{
				"used":      ov.UsedTunnelsTotal,
				"limit":     ov.MaxTunnels,
				"available": ov.AvailableTunnels,
			},
			"reserved_tcp": map[string]any{
				"assigned":  ov.AssignedReservedTCP,
				"total":     ov.MaxReservedTCP,
				"available": max(0, ov.MaxReservedTCP-ov.AssignedReservedTCP),
			},
			"reserved_udp": map[string]any{
				"assigned":  ov.AssignedReservedUDP,
				"total":     ov.MaxReservedUDP,
				"available": max(0, ov.MaxReservedUDP-ov.AssignedReservedUDP),
			},
		},
		"nodes": nodeOut,
	})
}

func (s *Server) handleExtTemplates(w http.ResponseWriter, r *http.Request) {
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
		list[i].RawYAML = ""
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleExtListUsers(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Users().List(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleExtCreateUser(w http.ResponseWriter, r *http.Request) {
	s.runIdempotent(w, r, func(rawBody []byte) (int, any, error) {
		var in struct {
			ExternalID  *string `json:"external_id"`
			Email       string  `json:"email"`
			Username    string  `json:"username"`
			DisplayName string  `json:"display_name"`
			Password    *string `json:"password"`
		}
		if err := json.Unmarshal(rawBody, &in); err != nil {
			return 0, nil, domain.ErrValidation("リクエストJSONの形式が不正です。", nil)
		}
		// If external_id already exists, return existing user cleanly for storefront convenience
		if in.ExternalID != nil && *in.ExternalID != "" {
			if existing, err := s.svc.Store.Users().GetByExternalID(r.Context(), *in.ExternalID); err == nil {
				return http.StatusOK, map[string]any{"user": existing, "existing": true}, nil
			}
		}
		pw := ""
		if in.Password != nil {
			pw = *in.Password
		}
		u, genPw, err := s.svc.CreateUser(r.Context(), service.CreateUserInput{
			Email:       in.Email,
			Username:    in.Username,
			DisplayName: in.DisplayName,
			Password:    pw,
			GlobalRole:  domain.GlobalRoleUser,
			ExternalID:  in.ExternalID,
		})
		if err != nil {
			return 0, nil, err
		}
		ak := currentExternalKey(r)
		s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, nil, "external.user_create", "user", u.ID, clientIP(r), nil)
		return http.StatusCreated, map[string]any{"user": u, "generated_password": genPw}, nil
	})
}

func (s *Server) handleExtGetUser(w http.ResponseWriter, r *http.Request) {
	u, err := s.svc.Store.Users().GetByID(r.Context(), chi.URLParam(r, "userID"))
	if err != nil {
		writeError(w, domain.ErrNotFound("ユーザー"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

func (s *Server) handleExtGetUserByExternalID(w http.ResponseWriter, r *http.Request) {
	u, err := s.svc.Store.Users().GetByExternalID(r.Context(), chi.URLParam(r, "externalID"))
	if err != nil {
		writeError(w, domain.ErrNotFound("外部IDユーザー"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

func (s *Server) handleExtListServers(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.Store.Servers().ListAll(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleExtCreateServer(w http.ResponseWriter, r *http.Request) {
	s.runIdempotent(w, r, func(rawBody []byte) (int, any, error) {
		var req struct {
			ExternalID   *string `json:"external_id"`
			Name         string  `json:"name"`
			Description  string  `json:"description"`
			OwnerUserID  string  `json:"owner_user_id"`
			TemplateSlug string  `json:"template_slug"`
			NodeID       string  `json:"node_id"`
			Limits       struct {
				CPUPercent int `json:"cpu_percent"`
				MemoryMB   int `json:"memory_mb"`
				DiskMB     int `json:"disk_mb"`
				MaxBackups int `json:"max_backups"`
			} `json:"limits"`
			Variables map[string]string `json:"variables"`
			Tunnel    struct {
				Enabled            *bool   `json:"enabled"`
				AssignmentMode     string  `json:"assignment_mode"`
				ReservedEndpointID *string `json:"reserved_endpoint_id"`
			} `json:"tunnel"`
			AutoStart         *bool `json:"auto_start"`
			StartOnCompletion *bool `json:"start_on_completion"`
		}
		if err := json.NewDecoder(bytes.NewReader(rawBody)).Decode(&req); err != nil {
			return 0, nil, domain.ErrValidation("リクエストJSONの形式が不正です。", nil)
		}

		srv, err := s.svc.CreateServer(r.Context(), service.CreateServerInput{
			Name:               req.Name,
			Description:        req.Description,
			OwnerUserID:        req.OwnerUserID,
			TemplateSlug:       req.TemplateSlug,
			NodeID:             req.NodeID,
			ExternalID:         req.ExternalID,
			CPULimitPercent:    req.Limits.CPUPercent,
			MemoryLimitMB:      req.Limits.MemoryMB,
			DiskLimitMB:        req.Limits.DiskMB,
			MaxBackups:         req.Limits.MaxBackups,
			Variables:          req.Variables,
			TunnelEnabled:      req.Tunnel.Enabled,
			AssignmentMode:     req.Tunnel.AssignmentMode,
			ReservedEndpointID: req.Tunnel.ReservedEndpointID,
			AutoStart:          req.AutoStart,
			StartOnCompletion:  req.StartOnCompletion,
		})
		if err != nil {
			return 0, nil, err
		}
		ak := currentExternalKey(r)
		s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, &srv.ID, "external.server_create", "server", srv.ID, clientIP(r), map[string]any{"external_id": srv.ExternalID})
		return http.StatusAccepted, srv, nil
	})
}

func (s *Server) handleExtGetServer(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.Store.Servers().GetByID(r.Context(), chi.URLParam(r, "serverID"))
	if err != nil {
		writeError(w, domain.ErrNotFound("サーバー"))
		return
	}
	writeJSON(w, http.StatusOK, srv)
}

func (s *Server) handleExtGetServerByExternalID(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.Store.Servers().GetByExternalID(r.Context(), chi.URLParam(r, "externalID"))
	if err != nil {
		if errors.Is(err, domain.ErrNoRows) {
			writeError(w, domain.ErrNotFound("外部IDサーバー"))
			return
		}
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, srv)
}

func (s *Server) handleExtUpdateServerBuild(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	var in service.UpdateServerBuildInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	srv, err := s.svc.UpdateServerBuild(r.Context(), srvID, in)
	if err != nil {
		writeError(w, err)
		return
	}
	ak := currentExternalKey(r)
	s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, &srv.ID, "external.server_build_update", "server", srv.ID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, srv)
}

func (s *Server) handleExtPowerServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	s.runIdempotent(w, r, func(rawBody []byte) (int, any, error) {
		var req struct {
			Action string `json:"action"`
		}
		if err := json.Unmarshal(rawBody, &req); err != nil {
			return 0, nil, domain.ErrValidation("リクエストJSONの形式が不正です。", nil)
		}
		if err := s.svc.PowerServer(r.Context(), srvID, req.Action); err != nil {
			return 0, nil, err
		}
		return http.StatusAccepted, map[string]any{"ok": true}, nil
	})
}

func (s *Server) handleExtSuspendServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	s.runIdempotent(w, r, func(rawBody []byte) (int, any, error) {
		var req struct {
			Reason string `json:"reason"`
		}
		if len(rawBody) > 0 {
			_ = json.Unmarshal(rawBody, &req)
		}
		srv, err := s.svc.SuspendServer(r.Context(), srvID, req.Reason)
		if err != nil {
			return 0, nil, err
		}
		ak := currentExternalKey(r)
		s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, &srv.ID, "external.server_suspend", "server", srv.ID, clientIP(r), map[string]any{"reason": req.Reason})
		return http.StatusOK, srv, nil
	})
}

func (s *Server) handleExtUnsuspendServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	s.runIdempotent(w, r, func(rawBody []byte) (int, any, error) {
		var req struct {
			AutoStart bool `json:"auto_start"`
		}
		if len(rawBody) > 0 {
			_ = json.Unmarshal(rawBody, &req)
		}
		srv, err := s.svc.UnsuspendServer(r.Context(), srvID, req.AutoStart)
		if err != nil {
			return 0, nil, err
		}
		ak := currentExternalKey(r)
		s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, &srv.ID, "external.server_unsuspend", "server", srv.ID, clientIP(r), nil)
		return http.StatusOK, srv, nil
	})
}

func (s *Server) handleExtDeleteServer(w http.ResponseWriter, r *http.Request) {
	srvID := chi.URLParam(r, "serverID")
	if err := s.svc.DeleteServer(r.Context(), srvID); err != nil {
		writeError(w, err)
		return
	}
	ak := currentExternalKey(r)
	s.svc.RecordAudit(r.Context(), "external_api_key", &ak.ID, ak.Name, nil, "external.server_delete", "server", srvID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Internal Remote Agent Enrollment & Event RPC ---

func (s *Server) handleAgentEnroll(w http.ResponseWriter, r *http.Request) {
	if ok, _ := s.loginLimit.Allow("enroll:" + clientIP(r)); !ok {
		writeError(w, domain.NewError(429, "RATE_LIMITED", "ノードの登録試行回数が上限に達しました。", nil))
		return
	}
	var req struct {
		EnrollmentToken string `json:"enrollment_token"`
		Address         string `json:"address"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	hash := security.SHA256Hex(strings.TrimSpace(req.EnrollmentToken))
	// Issue client certificate via Internal CA
	certPEM, keyPEM, fp, err := s.svc.CA.IssueNodeCert("enrolled")
	if err != nil {
		writeError(w, err)
		return
	}
	node, err := s.svc.Store.Nodes().CompleteEnrollment(r.Context(), hash, fp, req.Address)
	if err != nil {
		writeError(w, domain.ErrUnauthorized("Enrollment token が無効または期限切れです。"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"node_id":     node.ID,
		"ca_cert_pem": string(s.svc.CA.CertPEM),
		"cert_pem":    string(certPEM),
		"key_pem":     string(keyPEM),
		"fingerprint": fp,
	})
}

func (s *Server) handleAgentEventsPush(w http.ResponseWriter, r *http.Request) {
	// Only a client certificate verified by the TLS listener can identify an agent.
	if r.TLS == nil || len(r.TLS.VerifiedChains) == 0 || len(r.TLS.PeerCertificates) == 0 {
		writeError(w, domain.ErrUnauthorized("ノードのクライアント証明書が必要です。"))
		return
	}
	peer := r.TLS.PeerCertificates[0]
	if s.svc.CA == nil || peer.CheckSignatureFrom(s.svc.CA.Cert) != nil || !slices.Contains(peer.ExtKeyUsage, x509.ExtKeyUsageClientAuth) {
		writeError(w, domain.ErrUnauthorized("ノード証明書を確認できません。"))
		return
	}
	var ev nodegateway.AgentEvent
	if err := decodeJSON(r, &ev); err != nil {
		writeError(w, err)
		return
	}
	node, err := s.svc.Store.Nodes().GetByID(r.Context(), ev.NodeID)
	if err != nil || node.IsLocal || node.CertFingerprint != security.CertFingerprint(peer) {
		writeError(w, domain.ErrForbidden("登録済みのリモートノードが必要です。"))
		return
	}
	srv, err := s.svc.Store.Servers().GetByID(r.Context(), ev.ServerID)
	if err != nil || srv.NodeID != node.ID {
		writeError(w, domain.ErrForbidden("このサーバーはノードに割り当てられていません。"))
		return
	}
	s.svc.HandleAgentEvent(ev)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
