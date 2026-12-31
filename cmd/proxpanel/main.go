package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	stdruntime "runtime"
	"strings"
	"syscall"
	"time"

	"github.com/spf13/cobra"

	"github.com/yuzu-krs/proxpanel/internal/agent"
	"github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/agent/tunnel"
	"github.com/yuzu-krs/proxpanel/internal/api"
	"github.com/yuzu-krs/proxpanel/internal/api/ws"
	"github.com/yuzu-krs/proxpanel/internal/datamigrator"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway/inprocess"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

const Version = "0.3.1"

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	var (
		rootListen    string
		rootExtListen string
		rootDataDir   string
		rootOpen      bool
	)
	autoOpenDefault := len(os.Args) == 1 && (opsOS() == "windows" || opsOS() == "darwin")

	rootCmd := &cobra.Command{
		Use:   "proxpanel",
		Short: "Proxpanel - Proxlane連携 かんたんセルフホスト型ゲームサーバー管理パネル",
		RunE: func(cmd *cobra.Command, _ []string) error {
			return runServerProcess(cmd.Context(), true, rootListen, rootExtListen, rootDataDir, envOr("PROXPANEL_RUNTIME", "auto"), strings.EqualFold(os.Getenv("PROXLANE_MOCK"), "true"), envOr("PROXLANE_API_URL", "https://proxlane.com"), os.Getenv("PROXLANE_BIN"), rootOpen || autoOpenDefault)
		},
	}
	rootCmd.Flags().StringVar(&rootListen, "listen", envOr("PROXPANEL_LISTEN", ":8080"), "管理画面の待受アドレス")
	rootCmd.Flags().StringVar(&rootExtListen, "external-api-listen", envOr("PROXPANEL_EXTERNAL_LISTEN", "127.0.0.1:8081"), "外部連携API専用アドレス")
	rootCmd.Flags().StringVar(&rootDataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "データ保存先フォルダ")
	rootCmd.Flags().BoolVar(&rootOpen, "open", false, "起動時にブラウザで管理画面を自動的に開く")

	rootCmd.AddCommand(
		newAllInOneCmd(),
		newPanelCmd(),
		newAgentCmd(),
		newDBCmd(),
		newAdminCmd(),
		newMockProxlaneCmd(),
		&cobra.Command{
			Use:   "version",
			Short: "Print Proxpanel version",
			Run: func(_ *cobra.Command, _ []string) {
				fmt.Printf("proxpanel v%s\n", Version)
			},
		},
	)

	if err := rootCmd.Execute(); err != nil {
		os.Exit(1)
	}
}

func opsOS() string { return stdruntime.GOOS }

func openBrowserURL(url string) {
	var cmd *exec.Cmd
	switch stdruntime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func newAllInOneCmd() *cobra.Command {
	var (
		listenAddr    string
		extListenAddr string
		dataDir       string
		runtimeMode   string
		mockPx        bool
		pxAPIURL      string
		pxBin         string
		openBrowser   bool
	)
	cmd := &cobra.Command{
		Use:   "all-in-one",
		Short: "Run Control Plane (Panel UI/API/SQLite) and Local Node Agent in a single process",
		RunE: func(cmd *cobra.Command, _ []string) error {
			return runServerProcess(cmd.Context(), true, listenAddr, extListenAddr, dataDir, runtimeMode, mockPx, pxAPIURL, pxBin, openBrowser)
		},
	}
	cmd.Flags().StringVar(&listenAddr, "listen", envOr("PROXPANEL_LISTEN", ":8080"), "Admin Panel HTTP listen address (private LAN)")
	cmd.Flags().StringVar(&extListenAddr, "external-api-listen", envOr("PROXPANEL_EXTERNAL_LISTEN", "127.0.0.1:8081"), "Isolated External API listen address for Proxlane HTTP tunnel")
	cmd.Flags().StringVar(&dataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Data directory path")
	cmd.Flags().StringVar(&runtimeMode, "runtime", envOr("PROXPANEL_RUNTIME", "auto"), "Container runtime (auto|docker|host|mock)")
	cmd.Flags().BoolVar(&mockPx, "mock-proxlane", strings.EqualFold(os.Getenv("PROXLANE_MOCK"), "true"), "Enable built-in Proxlane API & CLI mock")
	cmd.Flags().StringVar(&pxAPIURL, "proxlane-api", envOr("PROXLANE_API_URL", "https://proxlane.com"), "Proxlane Control API base URL")
	cmd.Flags().StringVar(&pxBin, "proxlane-bin", os.Getenv("PROXLANE_BIN"), "Explicit path to proxlane CLI binary")
	cmd.Flags().BoolVar(&openBrowser, "open", false, "Open browser automatically after startup")
	return cmd
}

func newPanelCmd() *cobra.Command {
	var (
		listenAddr    string
		extListenAddr string
		dataDir       string
		mockPx        bool
		pxAPIURL      string
		pxBin         string
	)
	cmd := &cobra.Command{
		Use:   "panel",
		Short: "Run Control Plane only (for multi-node deployments)",
		RunE: func(cmd *cobra.Command, _ []string) error {
			return runServerProcess(cmd.Context(), false, listenAddr, extListenAddr, dataDir, "mock", mockPx, pxAPIURL, pxBin, false)
		},
	}
	cmd.Flags().StringVar(&listenAddr, "listen", envOr("PROXPANEL_LISTEN", ":8080"), "Admin Panel HTTP listen address (private LAN)")
	cmd.Flags().StringVar(&extListenAddr, "external-api-listen", envOr("PROXPANEL_EXTERNAL_LISTEN", "127.0.0.1:8081"), "Isolated External API listen address for Proxlane HTTP tunnel")
	cmd.Flags().StringVar(&dataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Data directory path")
	cmd.Flags().BoolVar(&mockPx, "mock-proxlane", strings.EqualFold(os.Getenv("PROXLANE_MOCK"), "true"), "Enable built-in Proxlane API mock")
	cmd.Flags().StringVar(&pxAPIURL, "proxlane-api", envOr("PROXLANE_API_URL", "https://proxlane.com"), "Proxlane Control API base URL")
	cmd.Flags().StringVar(&pxBin, "proxlane-bin", os.Getenv("PROXLANE_BIN"), "Explicit path to proxlane CLI binary")
	return cmd
}

func panelRunning(panelURL string) bool {
	client := &http.Client{
		Timeout:       time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Get(panelURL + "/api/health")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var health struct {
		Status   string `json:"status"`
		AllInOne *bool  `json:"all_in_one"`
	}
	return resp.StatusCode == http.StatusOK && json.NewDecoder(resp.Body).Decode(&health) == nil &&
		health.Status == "ok" && health.AllInOne != nil
}

func runServerProcess(
	parentCtx context.Context,
	allInOne bool,
	listenAddr, extListenAddr, dataDir, runtimeMode string,
	mockPx bool,
	pxAPIURL, pxBin string,
	openBrowser bool,
) error {
	ctx, stop := signal.NotifyContext(parentCtx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	absDataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return err
	}

	// Reserve the port before touching the database or starting games. The
	// desktop shortcut may be launched while the login instance is running.
	displayURL := "http://" + listenAddr
	if strings.HasPrefix(listenAddr, ":") {
		displayURL = "http://127.0.0.1" + listenAddr
	}
	listener, err := net.Listen("tcp", listenAddr)
	if err != nil {
		if openBrowser && panelRunning(displayURL) {
			openBrowserURL(displayURL)
			return nil
		}
		return fmt.Errorf("listen on %s: %w", listenAddr, err)
	}
	defer listener.Close()

	dbPath := filepath.Join(absDataDir, "proxpanel.db")
	store, err := sqlite.Open(ctx, dbPath)
	if err != nil {
		return fmt.Errorf("open sqlite db: %w", err)
	}
	defer store.Close()

	cipher, err := security.LoadOrInitMasterKey(os.Getenv("PROXPANEL_APP_KEY"), absDataDir)
	if err != nil {
		return err
	}
	ca, err := security.LoadOrInitCA(absDataDir)
	if err != nil {
		return err
	}

	var mockSrv *httptest.Server
	if mockPx {
		ms := proxlane.NewMockServer()
		mockSrv = httptest.NewServer(ms.Handler())
		defer mockSrv.Close()
		pxAPIURL = mockSrv.URL
		logger.Info("Proxlane mock server active", "url", pxAPIURL)
	}

	cliBin, cliArgs := proxlane.ResolveCLIBinary(pxBin, mockPx)
	cliVersion := proxlane.DetectCLIVersion(ctx, cliBin, cliArgs)

	wsHub := ws.NewHub()
	svcContainer := service.NewContainer(
		service.Config{
			DataDir:            absDataDir,
			AllInOne:           allInOne,
			MockProxlane:       mockPx,
			ProxlaneCLIVersion: cliVersion,
			PanelListen:        listenAddr,
			ExternalAPIListen:  extListenAddr,
		},
		store,
		cipher,
		ca,
		nil,
		proxlane.NewClient(pxAPIURL, nil),
		wsHub,
	)

	// Dedicated Proxlane HTTP Tunnel supervisor for the isolated External API listener
	extTunnelSup := tunnel.NewSupervisor(
		filepath.Join(absDataDir, "tunnels", "control-plane"),
		cliBin,
		cliArgs,
		func(_, _, status, publicAddr, errCode, errMsg string) {
			_ = store.Proxlane().UpdateExternalAPITunnelRuntime(context.Background(), status, publicAddr, errCode, errMsg)
		},
	)
	defer extTunnelSup.StopAll()
	svcContainer.ExtTunnelSup = extTunnelSup

	var localEng *agent.Engine
	if allInOne {
		rt, rtErr := runtime.NewAutoRuntime(ctx, runtimeMode)
		if rtErr != nil {
			return rtErr
		}
		localEng, err = agent.NewEngine("local", absDataDir, rt, cliBin, cliArgs, svcContainer.HandleAgentEvent)
		if err != nil {
			return err
		}
		defer localEng.Shutdown()
		gw := inprocess.NewGateway("", localEng, nil)
		svcContainer.Gateway = gw

		localNode, bootErr := svcContainer.Bootstrap(ctx)
		if bootErr != nil {
			return bootErr
		}
		if localNode != nil {
			gw.SetLocalNodeID(localNode.ID)
		}
		svcContainer.Cfg.RuntimeName = rt.Name()
		if !mockPx && runtimeMode != "mock" {
			svcContainer.LoginStartup = newLoginStartup(absDataDir, listenAddr, extListenAddr, runtimeMode)
			svcContainer.InitLoginStartup(ctx)
		}
		svcContainer.ReconcileAutoStartServers(ctx)
		svcContainer.StartBackgroundWorkers(ctx)
		logger.Info("Proxpanel all-in-one initialized",
			"listen", listenAddr,
			"runtime", rt.Name(),
			"proxlane_cli", cliVersion,
			"db", dbPath,
		)
	} else {
		svcContainer.Gateway = inprocess.NewGateway("", nil, nil)
		if _, bootErr := svcContainer.Bootstrap(ctx); bootErr != nil {
			return bootErr
		}
		svcContainer.StartBackgroundWorkers(ctx)
		logger.Info("Proxpanel panel initialized", "listen", listenAddr, "db", dbPath)
	}

	httpSrv := &http.Server{
		Addr:              listenAddr,
		Handler:           api.NewRouter(svcContainer),
		ReadHeaderTimeout: 10 * time.Second,
	}

	var extHTTPSrv *http.Server
	if strings.TrimSpace(extListenAddr) != "" {
		extHTTPSrv = &http.Server{
			Addr:              extListenAddr,
			Handler:           api.NewExternalOnlyRouter(svcContainer),
			ReadHeaderTimeout: 10 * time.Second,
		}
		go func() {
			if err := extHTTPSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				logger.Warn("Isolated External API listener stopped", "addr", extListenAddr, "err", err)
			}
		}()
		logger.Info("Isolated External API listener active", "listen", extListenAddr)
	}

	errCh := make(chan error, 1)
	go func() {
		if err := httpSrv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	fmt.Printf("\n  Proxpanel v%s が起動しました！\n  管理画面 URL: %s\n\n", Version, displayURL)
	if openBrowser {
		go func() {
			time.Sleep(400 * time.Millisecond)
			openBrowserURL(displayURL)
		}()
	}

	select {
	case <-ctx.Done():
		logger.Info("Shutting down Proxpanel gracefully...")
		shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if extHTTPSrv != nil {
			_ = extHTTPSrv.Shutdown(shutCtx)
		}
		return httpSrv.Shutdown(shutCtx)
	case srvErr := <-errCh:
		return srvErr
	}
}

func newAgentCmd() *cobra.Command {
	agentCmd := &cobra.Command{
		Use:   "agent",
		Short: "Standalone Node Agent commands for multi-node game hosts",
	}

	var panelURL, token, dataDir, advertiseAddr string
	enrollCmd := &cobra.Command{
		Use:   "enroll",
		Short: "Enroll this machine with a remote Proxpanel Control Plane using a one-time token",
		RunE: func(_ *cobra.Command, _ []string) error {
			body, _ := json.Marshal(map[string]string{
				"enrollment_token": token,
				"address":          advertiseAddr,
			})
			resp, err := http.Post(strings.TrimRight(panelURL, "/")+"/internal/agent/v1/enroll", "application/json", bytes.NewReader(body))
			if err != nil {
				return err
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return fmt.Errorf("enrollment failed with HTTP %d", resp.StatusCode)
			}
			var out struct {
				NodeID    string `json:"node_id"`
				CACertPEM string `json:"ca_cert_pem"`
				CertPEM   string `json:"cert_pem"`
				KeyPEM    string `json:"key_pem"`
			}
			if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
				return err
			}
			certDir := filepath.Join(dataDir, "agent", "certs")
			if err := os.MkdirAll(certDir, 0o700); err != nil {
				return err
			}
			_ = os.WriteFile(filepath.Join(certDir, "ca.crt"), []byte(out.CACertPEM), 0o644)
			_ = os.WriteFile(filepath.Join(certDir, "node.crt"), []byte(out.CertPEM), 0o644)
			_ = os.WriteFile(filepath.Join(certDir, "node.key"), []byte(out.KeyPEM), 0o600)
			cfgBytes, _ := json.MarshalIndent(map[string]string{
				"node_id":   out.NodeID,
				"panel_url": panelURL,
			}, "", "  ")
			_ = os.WriteFile(filepath.Join(dataDir, "agent", "config.json"), cfgBytes, 0o600)
			fmt.Printf("Node enrolled successfully (node_id=%s)\n", out.NodeID)
			return nil
		},
	}
	enrollCmd.Flags().StringVar(&panelURL, "panel-url", "", "Panel URL (e.g. https://192.168.1.10:8080)")
	enrollCmd.Flags().StringVar(&token, "token", "", "One-time enrollment token")
	enrollCmd.Flags().StringVar(&advertiseAddr, "address", "", "Agent advertise address")
	enrollCmd.Flags().StringVar(&dataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Agent data directory")
	_ = enrollCmd.MarkFlagRequired("panel-url")
	_ = enrollCmd.MarkFlagRequired("token")

	var runDataDir, runRuntime string
	runCmd := &cobra.Command{
		Use:   "run",
		Short: "Start the standalone Node Agent daemon",
		RunE: func(cmd *cobra.Command, _ []string) error {
			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			rt, err := runtime.NewAutoRuntime(ctx, runRuntime)
			if err != nil {
				return err
			}
			cliBin, cliArgs := proxlane.ResolveCLIBinary(os.Getenv("PROXLANE_BIN"), false)
			eng, err := agent.NewEngine("standalone", runDataDir, rt, cliBin, cliArgs, nil)
			if err != nil {
				return err
			}
			defer eng.Shutdown()
			slog.Info("Standalone Node Agent started", "runtime", rt.Name(), "data_dir", runDataDir)
			<-ctx.Done()
			return nil
		},
	}
	runCmd.Flags().StringVar(&runDataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Agent data directory")
	runCmd.Flags().StringVar(&runRuntime, "runtime", envOr("PROXPANEL_RUNTIME", "auto"), "Container runtime")

	agentCmd.AddCommand(enrollCmd, runCmd)
	return agentCmd
}

func newDBCmd() *cobra.Command {
	dbCmd := &cobra.Command{
		Use:   "db",
		Short: "Database schema migration, online backup, and engine migration utilities",
	}

	var dataDir string
	migrateCmd := &cobra.Command{
		Use:   "migrate",
		Short: "Apply embedded database migrations",
		RunE: func(cmd *cobra.Command, _ []string) error {
			dbPath := filepath.Join(dataDir, "proxpanel.db")
			store, err := sqlite.Open(cmd.Context(), dbPath)
			if err != nil {
				return err
			}
			defer store.Close()
			fmt.Printf("Migrations applied successfully (%s)\n", dbPath)
			return nil
		},
	}
	migrateCmd.Flags().StringVar(&dataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Data directory")

	var bkDataDir, bkOut string
	backupCmd := &cobra.Command{
		Use:   "backup",
		Short: "Create a consistent online snapshot of the SQLite database",
		RunE: func(cmd *cobra.Command, _ []string) error {
			store, err := sqlite.Open(cmd.Context(), filepath.Join(bkDataDir, "proxpanel.db"))
			if err != nil {
				return err
			}
			defer store.Close()
			if err := store.BackupToFile(cmd.Context(), bkOut); err != nil {
				return err
			}
			fmt.Printf("Online SQLite snapshot written to %s\n", bkOut)
			return nil
		},
	}
	backupCmd.Flags().StringVar(&bkDataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Data directory")
	backupCmd.Flags().StringVar(&bkOut, "output", "./proxpanel-backup.sqlite", "Output snapshot file")

	var fromDSN, toDSN string
	migEngineCmd := &cobra.Command{
		Use:   "migrate-engine",
		Short: "Migrate and checksum-verify all records between storage engines (SQLite -> SQLite / future PostgreSQL)",
		RunE: func(cmd *cobra.Command, _ []string) error {
			srcPath := strings.TrimPrefix(fromDSN, "sqlite://")
			if strings.HasPrefix(toDSN, "postgres://") || strings.HasPrefix(toDSN, "postgresql://") {
				return fmt.Errorf("PostgreSQL repository adapter is scheduled for Phase 3; Repository & DataMigrator snapshot pipeline is ready")
			}
			dstPath := strings.TrimPrefix(toDSN, "sqlite://")
			src, err := sqlite.Open(cmd.Context(), srcPath)
			if err != nil {
				return err
			}
			defer src.Close()
			dst, err := sqlite.Open(cmd.Context(), dstPath)
			if err != nil {
				return err
			}
			defer dst.Close()
			rep, err := datamigrator.MigrateBetweenStores(cmd.Context(), src, dst)
			if err != nil {
				return err
			}
			out, _ := json.MarshalIndent(rep, "", "  ")
			fmt.Println(string(out))
			return nil
		},
	}
	migEngineCmd.Flags().StringVar(&fromDSN, "from", "", "Source database path or DSN")
	migEngineCmd.Flags().StringVar(&toDSN, "to", "", "Target database path or DSN")
	_ = migEngineCmd.MarkFlagRequired("from")
	_ = migEngineCmd.MarkFlagRequired("to")

	dbCmd.AddCommand(migrateCmd, backupCmd, migEngineCmd)
	return dbCmd
}

func newAdminCmd() *cobra.Command {
	adminCmd := &cobra.Command{
		Use:   "admin",
		Short: "Emergency local administrator CLI operations",
	}
	var dataDir, ident, newPw string
	resetCmd := &cobra.Command{
		Use:   "reset-password",
		Short: "Reset a user's password locally",
		RunE: func(cmd *cobra.Command, _ []string) error {
			store, err := sqlite.Open(cmd.Context(), filepath.Join(dataDir, "proxpanel.db"))
			if err != nil {
				return err
			}
			defer store.Close()
			u, err := store.Users().GetByEmailOrUsername(cmd.Context(), ident)
			if err != nil {
				return fmt.Errorf("user %q not found", ident)
			}
			if len(newPw) < 8 || strings.TrimSpace(newPw) == "" {
				return fmt.Errorf("new password must be at least 8 characters and cannot be blank")
			}
			h, err := security.HashPassword(newPw)
			if err != nil {
				return err
			}
			u.PasswordHash = h
			if err := store.Users().Update(cmd.Context(), u); err != nil {
				return err
			}
			fmt.Printf("Password updated for user %s (%s)\n", u.Username, u.Email)
			return nil
		},
	}
	resetCmd.Flags().StringVar(&dataDir, "data-dir", envOr("PROXPANEL_DATA_DIR", "./data"), "Data directory")
	resetCmd.Flags().StringVar(&ident, "user", "", "Username or email")
	resetCmd.Flags().StringVar(&newPw, "password", "", "New password (min 8 chars)")
	_ = resetCmd.MarkFlagRequired("user")
	_ = resetCmd.MarkFlagRequired("password")

	adminCmd.AddCommand(resetCmd)
	return adminCmd
}

func newMockProxlaneCmd() *cobra.Command {
	mockCmd := &cobra.Command{
		Use:    "mock-proxlane",
		Hidden: true,
		Short:  "Internal Proxlane CLI simulator used when --mock-proxlane is enabled",
	}
	mockCmd.AddCommand(&cobra.Command{
		Use: "version",
		Run: func(_ *cobra.Command, _ []string) {
			fmt.Println("proxlane v0.1.76 (mock)")
		},
	})

	var cfgPath, clientCfgPath, clientName, logFmt string
	var noLocalCheck, noAutoUpdate bool
	startCmd := &cobra.Command{
		Use: "start",
		RunE: func(cmd *cobra.Command, _ []string) error {
			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			return proxlane.RunMockCLI(ctx, cfgPath)
		},
	}
	startCmd.Flags().StringVar(&cfgPath, "config", "proxlane.yml", "Path to proxlane.yml")
	startCmd.Flags().StringVar(&clientCfgPath, "client-config", "", "Path to client.yaml")
	startCmd.Flags().StringVar(&clientName, "client-name", "", "Session profile prefix")
	startCmd.Flags().StringVar(&logFmt, "log-format", "json", "Output log format")
	startCmd.Flags().BoolVar(&noLocalCheck, "no-local-check", false, "Disable periodic local TCP probes")
	startCmd.Flags().BoolVar(&noAutoUpdate, "no-auto-update", false, "Disable automatic CLI update checks")
	mockCmd.AddCommand(startCmd)
	return mockCmd
}
