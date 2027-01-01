package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

func (s *Server) handleServerWebSocket(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srvID := chi.URLParam(r, "serverID")
	srv, err := s.svc.AuthorizeServer(r.Context(), u, srvID, domain.PermConsoleRead)
	if err != nil {
		writeError(w, err)
		return
	}

	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// Send initial backlog + current server/tunnel status
	lines, stats, _ := s.svc.Gateway.GetConsoleBacklog(ctx, srv.NodeID, srv.ID)
	if len(lines) > 0 {
		initFrame, _ := json.Marshal(map[string]any{
			"type":  "console.output",
			"lines": lines,
		})
		_ = conn.Write(ctx, websocket.MessageText, initFrame)
	}
	if stats != nil {
		stFrame, _ := json.Marshal(map[string]any{
			"type":               "server.stats",
			"state":              stats.State,
			"cpu_percent":        stats.CPUPercent,
			"memory_bytes":       stats.MemoryBytes,
			"memory_limit_bytes": stats.MemoryLimitBytes,
			"disk_bytes":         stats.DiskBytes,
			"disk_limit_bytes":   stats.DiskLimitBytes,
			"net_rx_bytes":       stats.NetRxBytes,
			"net_tx_bytes":       stats.NetTxBytes,
			"uptime_seconds":     stats.UptimeSeconds,
		})
		_ = conn.Write(ctx, websocket.MessageText, stFrame)
	}

	sub := s.svc.WSHub.Subscribe(srv.ID)
	defer s.svc.WSHub.Unsubscribe(sub)

	// A connection can outlive a session, a PAT, or an administrator role.
	raw := s.extractClientToken(r)
	authorize := func(perm string) error {
		user, _, err := s.svc.AuthenticateClientToken(ctx, raw)
		if err != nil {
			return err
		}
		_, err = s.svc.AuthorizeServer(ctx, user, srv.ID, perm)
		return err
	}

	// Reader goroutine for client commands & power actions
	go func() {
		defer cancel()
		for {
			_, msg, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var in struct {
				Type    string `json:"type"`
				Command string `json:"command"`
				Action  string `json:"action"`
			}
			if json.Unmarshal(msg, &in) != nil {
				continue
			}
			switch in.Type {
			case "console.command":
				if authorize(domain.PermConsoleWrite) == nil {
					_ = s.svc.Gateway.SendCommand(ctx, srv.NodeID, srv.ID, in.Command)
				}
			case "power.action":
				if authorize(domain.PermPowerManage) == nil {
					_ = s.svc.PowerServer(ctx, srv.ID, in.Action)
				}
			}
		}
	}()

	// Periodic RBAC re-verification every 60s per docs/security.md
	revalTicker := time.NewTicker(60 * time.Second)
	defer revalTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			_ = conn.Close(websocket.StatusNormalClosure, "closed")
			return
		case frame, ok := <-sub.Ch:
			if !ok {
				return
			}
			writeCtx, wCancel := context.WithTimeout(ctx, 5*time.Second)
			err := conn.Write(writeCtx, websocket.MessageText, frame)
			wCancel()
			if err != nil {
				return
			}
		case <-revalTicker.C:
			if authorize(domain.PermConsoleRead) != nil {
				_ = conn.Close(websocket.StatusPolicyViolation, "permission revoked")
				return
			}
		}
	}
}

// --- File Manager & Backup Handlers ---

func (s *Server) handleListFiles(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermFilesRead)
	if err != nil {
		writeError(w, err)
		return
	}
	rel := r.URL.Query().Get("path")
	if rel == "" {
		rel = "/"
	}
	entries, err := s.svc.Gateway.ListFiles(r.Context(), srv.NodeID, srv.ID, rel)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": rel, "entries": entries})
}

func (s *Server) handleReadFileContent(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermFilesRead)
	if err != nil {
		writeError(w, err)
		return
	}
	rel := r.URL.Query().Get("path")
	data, err := s.svc.Gateway.ReadFile(r.Context(), srv.NodeID, srv.ID, rel, 2*1024*1024)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": rel, "content": string(data)})
}

func (s *Server) handleWriteFileContent(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermFilesWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Gateway.WriteFile(r.Context(), srv.NodeID, srv.ID, req.Path, []byte(req.Content), srv.DiskLimitMB); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "file.write", "file", req.Path, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleUploadFile(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermFilesWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	// ParseMultipartForm's memory limit alone does not limit temporary disk use.
	if srv.DiskLimitMB > 0 {
		r.Body = http.MaxBytesReader(w, r.Body, (int64(srv.DiskLimitMB)+1)<<20)
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, domain.NewError(http.StatusRequestEntityTooLarge, "UPLOAD_TOO_LARGE", "アップロードがサーバーのディスク上限を超えています。", nil))
			return
		}
		writeError(w, domain.ErrValidation("マルチパートアップロードの解析に失敗しました。", nil))
		return
	}
	dir := r.URL.Query().Get("dir")
	if dir == "" {
		dir = "/"
	}
	file, hdr, err := r.FormFile("file")
	if err != nil {
		writeError(w, domain.ErrValidation("file フィールドが必要です。", nil))
		return
	}
	defer file.Close()

	targetPath := path.Join(dir, path.Base(strings.ReplaceAll(hdr.Filename, "\\", "/")))
	written, err := s.svc.Gateway.UploadStream(r.Context(), srv.NodeID, srv.ID, targetPath, file, srv.DiskLimitMB)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "file.upload", "file", targetPath, clientIP(r), map[string]any{"bytes": written})
	writeJSON(w, http.StatusCreated, map[string]any{"path": targetPath, "size_bytes": written})
}

func (s *Server) handleDownloadFile(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermFilesRead)
	if err != nil {
		writeError(w, err)
		return
	}
	rel := r.URL.Query().Get("path")
	fileName := path.Base(rel)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fileName))
	w.Header().Set("Content-Type", "application/octet-stream")
	if err := s.svc.Gateway.DownloadStream(r.Context(), srv.NodeID, srv.ID, rel, w); err != nil {
		writeError(w, err)
	}
}

func (s *Server) handleMutateFile(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermFilesWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Op          string `json:"op"` // mkdir | rename | move | copy | delete
		Path        string `json:"path"`
		Destination string `json:"destination"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Gateway.MutateFile(r.Context(), srv.NodeID, srv.ID, req.Op, req.Path, req.Destination); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "file."+req.Op, "file", req.Path, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCompressFiles(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermFilesWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Paths       []string `json:"paths"`
		Destination string   `json:"destination"`
		Format      string   `json:"format"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if err := s.svc.Gateway.CompressFiles(r.Context(), srv.NodeID, srv.ID, req.Paths, req.Destination, req.Format, srv.DiskLimitMB); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "archive": req.Destination})
}

func (s *Server) handleDecompressArchive(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermFilesWrite)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		ArchivePath string `json:"archive_path"`
		Destination string `json:"destination"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if req.Destination == "" {
		req.Destination = "/"
	}
	if err := s.svc.Gateway.DecompressArchive(r.Context(), srv.NodeID, srv.ID, req.ArchivePath, req.Destination, srv.DiskLimitMB); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleListBackups(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermBackupsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	list, err := s.svc.Store.Backups().ListByServer(r.Context(), srv.ID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": list})
}

func (s *Server) handleCreateBackup(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermBackupsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	_ = decodeJSON(r, &req)
	bk, err := s.svc.CreateBackup(r.Context(), srv.ID, req.Name)
	if err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(context.WithoutCancel(r.Context()), "user", &u.ID, u.Username, &srv.ID, "backup.create", "backup", bk.ID, clientIP(r), nil)
	writeJSON(w, http.StatusCreated, bk)
}

func (s *Server) handleRestoreBackup(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermBackupsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	bkID := chi.URLParam(r, "backupID")
	if err := s.svc.RestoreBackup(r.Context(), srv.ID, bkID); err != nil {
		writeError(w, err)
		return
	}
	s.svc.RecordAudit(r.Context(), "user", &u.ID, u.Username, &srv.ID, "backup.restore", "backup", bkID, clientIP(r), nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleToggleBackupLock(w http.ResponseWriter, r *http.Request) {
	srv, err := s.svc.AuthorizeServer(r.Context(), currentUser(r), chi.URLParam(r, "serverID"), domain.PermBackupsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	bkID := chi.URLParam(r, "backupID")
	bk, err := s.svc.Store.Backups().GetByID(r.Context(), bkID)
	if err != nil || bk.ServerID != srv.ID {
		writeError(w, domain.ErrNotFound("バックアップ"))
		return
	}
	var req struct {
		IsLocked bool `json:"is_locked"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, err)
		return
	}
	if bk.Status == "creating" || (req.IsLocked && bk.Status != "completed") {
		writeError(w, domain.ErrConflict("BACKUP_NOT_READY", "作成が完了してからバックアップを保護できます。", nil))
		return
	}
	bk.IsLocked = req.IsLocked
	if err := s.svc.Store.Backups().Update(r.Context(), bk); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bk)
}

func (s *Server) handleDeleteBackup(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)
	srv, err := s.svc.AuthorizeServer(r.Context(), u, chi.URLParam(r, "serverID"), domain.PermBackupsManage)
	if err != nil {
		writeError(w, err)
		return
	}
	bkID := chi.URLParam(r, "backupID")
	if err := s.svc.DeleteBackup(r.Context(), srv.ID, bkID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
