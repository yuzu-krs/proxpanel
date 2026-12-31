package inprocess

import (
	"context"
	"io"

	"github.com/yuzu-krs/proxpanel/internal/agent"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway"
)

// Gateway routes NodeGateway operations directly to the in-process local agent.Engine (used in `all-in-one` mode),
// with optional fallback to a remote mTLS gateway for additional remote nodes.
type Gateway struct {
	localNodeID string
	localEngine *agent.Engine
	remote      nodegateway.NodeGateway
}

func NewGateway(localNodeID string, localEngine *agent.Engine, remote nodegateway.NodeGateway) *Gateway {
	return &Gateway{
		localNodeID: localNodeID,
		localEngine: localEngine,
		remote:      remote,
	}
}

func (g *Gateway) SetLocalNodeID(id string) {
	g.localNodeID = id
	if g.localEngine != nil {
		g.localEngine.SetNodeID(id)
	}
}

func (g *Gateway) isLocal(nodeID string) bool {
	return g.localEngine != nil && (nodeID == "" || nodeID == g.localNodeID)
}

func (g *Gateway) DeployServer(ctx context.Context, nodeID string, req nodegateway.DeployRequest) error {
	if g.isLocal(nodeID) {
		return g.localEngine.DeployServer(ctx, req)
	}
	if g.remote != nil {
		return g.remote.DeployServer(ctx, nodeID, req)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) PowerAction(ctx context.Context, nodeID, serverID, action string, spec *nodegateway.DeployRequest) error {
	if g.isLocal(nodeID) {
		return g.localEngine.PowerAction(ctx, serverID, action, spec)
	}
	if g.remote != nil {
		return g.remote.PowerAction(ctx, nodeID, serverID, action, spec)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) SendCommand(ctx context.Context, nodeID, serverID, command string) error {
	if g.isLocal(nodeID) {
		return g.localEngine.SendCommand(ctx, serverID, command)
	}
	if g.remote != nil {
		return g.remote.SendCommand(ctx, nodeID, serverID, command)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) SyncTunnel(ctx context.Context, nodeID string, req nodegateway.TunnelSyncRequest) error {
	if g.isLocal(nodeID) {
		return g.localEngine.SyncTunnel(ctx, req)
	}
	if g.remote != nil {
		return g.remote.SyncTunnel(ctx, nodeID, req)
	}
	return nil
}

func (g *Gateway) DeleteServerData(ctx context.Context, nodeID, serverID string) error {
	if g.isLocal(nodeID) {
		return g.localEngine.DeleteServerData(ctx, serverID)
	}
	if g.remote != nil {
		return g.remote.DeleteServerData(ctx, nodeID, serverID)
	}
	return nil
}

func (g *Gateway) GetConsoleBacklog(ctx context.Context, nodeID, serverID string) ([]string, *domain.ServerStats, error) {
	if g.isLocal(nodeID) {
		return g.localEngine.GetConsoleBacklog(ctx, serverID)
	}
	if g.remote != nil {
		return g.remote.GetConsoleBacklog(ctx, nodeID, serverID)
	}
	return []string{}, nil, nil
}

func (g *Gateway) ListFiles(ctx context.Context, nodeID, serverID, relPath string) ([]domain.FileEntry, error) {
	if g.isLocal(nodeID) {
		return g.localEngine.ListFiles(serverID, relPath)
	}
	if g.remote != nil {
		return g.remote.ListFiles(ctx, nodeID, serverID, relPath)
	}
	return nil, domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) ReadFile(ctx context.Context, nodeID, serverID, relPath string, maxBytes int64) ([]byte, error) {
	if g.isLocal(nodeID) {
		return g.localEngine.ReadFile(serverID, relPath, maxBytes)
	}
	if g.remote != nil {
		return g.remote.ReadFile(ctx, nodeID, serverID, relPath, maxBytes)
	}
	return nil, domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) WriteFile(ctx context.Context, nodeID, serverID, relPath string, data []byte, diskLimitMB int) error {
	if g.isLocal(nodeID) {
		return g.localEngine.WriteFile(serverID, relPath, data, diskLimitMB)
	}
	if g.remote != nil {
		return g.remote.WriteFile(ctx, nodeID, serverID, relPath, data, diskLimitMB)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) UploadStream(ctx context.Context, nodeID, serverID, relPath string, r io.Reader, diskLimitMB int) (int64, error) {
	if g.isLocal(nodeID) {
		return g.localEngine.UploadStream(serverID, relPath, r, diskLimitMB)
	}
	if g.remote != nil {
		return g.remote.UploadStream(ctx, nodeID, serverID, relPath, r, diskLimitMB)
	}
	return 0, domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) DownloadStream(ctx context.Context, nodeID, serverID, relPath string, w io.Writer) error {
	if g.isLocal(nodeID) {
		return g.localEngine.DownloadStream(serverID, relPath, w)
	}
	if g.remote != nil {
		return g.remote.DownloadStream(ctx, nodeID, serverID, relPath, w)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) MutateFile(ctx context.Context, nodeID, serverID, op, srcPath, dstPath string) error {
	if g.isLocal(nodeID) {
		return g.localEngine.MutateFile(serverID, op, srcPath, dstPath)
	}
	if g.remote != nil {
		return g.remote.MutateFile(ctx, nodeID, serverID, op, srcPath, dstPath)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) CompressFiles(ctx context.Context, nodeID, serverID string, paths []string, destArchive, format string, diskLimitMB int) error {
	if g.isLocal(nodeID) {
		return g.localEngine.CompressFiles(serverID, paths, destArchive, format, diskLimitMB)
	}
	if g.remote != nil {
		return g.remote.CompressFiles(ctx, nodeID, serverID, paths, destArchive, format, diskLimitMB)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) DecompressArchive(ctx context.Context, nodeID, serverID, archivePath, destDir string, diskLimitMB int) error {
	if g.isLocal(nodeID) {
		return g.localEngine.DecompressArchive(serverID, archivePath, destDir, diskLimitMB)
	}
	if g.remote != nil {
		return g.remote.DecompressArchive(ctx, nodeID, serverID, archivePath, destDir, diskLimitMB)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) CreateLocalBackup(ctx context.Context, nodeID, serverID, backupID string) (string, int64, string, error) {
	if g.isLocal(nodeID) {
		return g.localEngine.CreateLocalBackup(serverID, backupID)
	}
	if g.remote != nil {
		return g.remote.CreateLocalBackup(ctx, nodeID, serverID, backupID)
	}
	return "", 0, "", domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) RestoreLocalBackup(ctx context.Context, nodeID, serverID, storagePath string, diskLimitMB int) error {
	if g.isLocal(nodeID) {
		return g.localEngine.RestoreLocalBackup(ctx, serverID, storagePath, diskLimitMB)
	}
	if g.remote != nil {
		return g.remote.RestoreLocalBackup(ctx, nodeID, serverID, storagePath, diskLimitMB)
	}
	return domain.ErrConflict("NODE_OFFLINE", "対象リモートノードへ接続できません。", nil)
}

func (g *Gateway) DeleteLocalBackup(ctx context.Context, nodeID, storagePath string) error {
	if g.isLocal(nodeID) {
		return g.localEngine.DeleteLocalBackup(storagePath)
	}
	if g.remote != nil {
		return g.remote.DeleteLocalBackup(ctx, nodeID, storagePath)
	}
	return nil
}
