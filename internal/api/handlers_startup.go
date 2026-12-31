package api

import (
	"net/http"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

type startupStatus struct {
	Supported bool `json:"supported"`
	Enabled   bool `json:"enabled"`
}

func (s *Server) handleGetStartup(w http.ResponseWriter, r *http.Request) {
	startup := s.svc.LoginStartup
	if startup == nil {
		writeJSON(w, http.StatusOK, startupStatus{})
		return
	}
	enabled, err := startup.Enabled()
	if err != nil {
		writeError(w, domain.NewError(http.StatusInternalServerError, "STARTUP_READ_FAILED", "Windows の自動起動設定を確認できませんでした。", nil))
		return
	}
	writeJSON(w, http.StatusOK, startupStatus{Supported: true, Enabled: enabled})
}

func (s *Server) handleSetStartup(w http.ResponseWriter, r *http.Request) {
	startup := s.svc.LoginStartup
	if startup == nil {
		writeError(w, domain.ErrValidation("この環境では Windows の自動起動を設定できません。", nil))
		return
	}
	var in struct {
		Enabled *bool `json:"enabled"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, err)
		return
	}
	if in.Enabled == nil {
		writeError(w, domain.ErrValidation("enabled を指定してください。", nil))
		return
	}
	if err := startup.SetEnabled(*in.Enabled); err != nil {
		writeError(w, domain.NewError(http.StatusInternalServerError, "STARTUP_UPDATE_FAILED", "Windows の自動起動設定を変更できませんでした。", nil))
		return
	}
	u := currentUser(r)
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, nil, "settings.startup", "settings", "startup", clientIP(r), map[string]any{"enabled": *in.Enabled})
	s.handleGetStartup(w, r)
}
