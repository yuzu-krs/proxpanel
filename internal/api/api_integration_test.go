package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/agent"
	"github.com/yuzu-krs/proxpanel/internal/agent/runtime"
	"github.com/yuzu-krs/proxpanel/internal/api"
	"github.com/yuzu-krs/proxpanel/internal/api/ws"
	"github.com/yuzu-krs/proxpanel/internal/domain"
	"github.com/yuzu-krs/proxpanel/internal/nodegateway/inprocess"
	"github.com/yuzu-krs/proxpanel/internal/proxlane"
	"github.com/yuzu-krs/proxpanel/internal/repository/sqlite"
	"github.com/yuzu-krs/proxpanel/internal/security"
	"github.com/yuzu-krs/proxpanel/internal/service"
)

func TestFullAPIFlow_Setup_Proxlane_ExternalProvisioning_Suspend(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()

	// 1. Mock Proxlane API server
	pxMock := proxlane.NewMockServer()
	pxSrv := httptest.NewServer(pxMock.Handler())
	defer pxSrv.Close()

	// 2. Open SQLite store & Crypto
	store, err := sqlite.Open(ctx, filepath.Join(tmpDir, "proxpanel.db"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer store.Close()

	cipher, err := security.LoadOrInitMasterKey("test-master-secret-key-for-ci", tmpDir)
	if err != nil {
		t.Fatalf("cipher: %v", err)
	}
	ca, err := security.LoadOrInitCA(tmpDir)
	if err != nil {
		t.Fatalf("ca: %v", err)
	}

	wsHub := ws.NewHub()
	svcContainer := service.NewContainer(
		service.Config{
			DataDir:            tmpDir,
			AllInOne:           true,
			MockProxlane:       true,
			ProxlaneCLIVersion: "v0.1.76",
			PanelListen:        "127.0.0.1:8080",
			ExternalAPIListen:  "127.0.0.1:8081",
		},
		store,
		cipher,
		ca,
		nil,
		proxlane.NewClient(pxSrv.URL, pxSrv.Client()),
		wsHub,
	)

	engWithEvents, err := agent.NewEngine("local", tmpDir, runtime.NewMockRuntime(), "proxlane", nil, svcContainer.HandleAgentEvent)
	if err != nil {
		t.Fatalf("agent engine: %v", err)
	}
	defer engWithEvents.Shutdown()
	gw := inprocess.NewGateway("", engWithEvents, nil)
	svcContainer.Gateway = gw

	localNode, err := svcContainer.Bootstrap(ctx)
	if err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	gw.SetLocalNodeID(localNode.ID)

	panelSrv := httptest.NewServer(api.NewRouter(svcContainer))
	defer panelSrv.Close()

	// Step A: Setup Initialize (creates Admin + links Proxlane Plus token)
	setupBody, _ := json.Marshal(map[string]any{
		"email":          "owner@example.com",
		"username":       "owner",
		"display_name":   "Server Owner",
		"password":       "AdminPass123!",
		"proxlane_token": "pxl_plus_live_token_9999",
	})
	resp, err := http.Post(panelSrv.URL+"/api/v1/setup/initialize", "application/json", bytes.NewReader(setupBody))
	if err != nil || resp.StatusCode != http.StatusCreated {
		t.Fatalf("setup initialize failed: status=%v err=%v", resp.StatusCode, err)
	}
	cookies := resp.Cookies()
	_ = resp.Body.Close()

	// Step B: Issue External Provisioning API Key as Admin
	keyBody, _ := json.Marshal(map[string]any{
		"name": "Storefront Billing Key",
	})
	reqKey, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/admin/external-keys", bytes.NewReader(keyBody))
	reqKey.Header.Set("Content-Type", "application/json")
	for _, ck := range cookies {
		reqKey.AddCookie(ck)
	}
	keyResp, err := http.DefaultClient.Do(reqKey)
	if err != nil || keyResp.StatusCode != http.StatusCreated {
		t.Fatalf("create external key failed: status=%v err=%v", keyResp.StatusCode, err)
	}
	var keyOut struct {
		PlainKey string `json:"plain_key"`
	}
	_ = json.NewDecoder(keyResp.Body).Decode(&keyOut)
	_ = keyResp.Body.Close()
	if keyOut.PlainKey == "" {
		t.Fatalf("expected plain_key")
	}

	// Step C: External Storefront creates Customer User + Provisions Reserved-Port Server with Idempotency-Key
	extUserBody, _ := json.Marshal(map[string]any{
		"external_id":  "cus_stripe_001",
		"email":        "customer1@example.com",
		"username":     "customer1",
		"display_name": "Customer One",
	})
	uReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/external/v1/users", bytes.NewReader(extUserBody))
	uReq.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
	uReq.Header.Set("Idempotency-Key", "idem-user-001")
	uResp, err := http.DefaultClient.Do(uReq)
	if err != nil || uResp.StatusCode != http.StatusCreated {
		t.Fatalf("ext create user failed: status=%v err=%v", uResp.StatusCode, err)
	}
	var uOut struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.NewDecoder(uResp.Body).Decode(&uOut)
	_ = uResp.Body.Close()

	srvPayload, _ := json.Marshal(map[string]any{
		"external_id":   "sub_stripe_777",
		"name":          "Customer Paper Server",
		"owner_user_id": uOut.User.ID,
		"template_slug": "minecraft-java-paper",
		"node_id":       "auto",
		"limits": map[string]any{
			"cpu_percent": 200,
			"memory_mb":   4096,
			"disk_mb":     10240,
			"max_backups": 2,
		},
		"variables": map[string]string{
			"MC_VERSION": "1.21.4",
			"EULA":       "true",
		},
		"tunnel": map[string]any{
			"enabled":         true,
			"assignment_mode": "reserved",
		},
		"start_on_completion": true,
	})

	sReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/external/v1/servers", bytes.NewReader(srvPayload))
	sReq.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
	sReq.Header.Set("Idempotency-Key", "idem-srv-777")
	sResp, err := http.DefaultClient.Do(sReq)
	if err != nil || sResp.StatusCode != http.StatusAccepted {
		t.Fatalf("ext create server failed: status=%v err=%v", sResp.StatusCode, err)
	}
	var createdSrv struct {
		ID string `json:"id"`
	}
	_ = json.NewDecoder(sResp.Body).Decode(&createdSrv)
	_ = sResp.Body.Close()

	// Replay exact same Idempotency-Key -> must return cached response without creating a 2nd server!
	sReqReplay, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/external/v1/servers", bytes.NewReader(srvPayload))
	sReqReplay.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
	sReqReplay.Header.Set("Idempotency-Key", "idem-srv-777")
	sRespReplay, err := http.DefaultClient.Do(sReqReplay)
	if err != nil || sRespReplay.Header.Get("Idempotent-Replayed") != "true" {
		t.Fatalf("expected Idempotent-Replayed=true, got %v (err=%v)", sRespReplay.Header.Get("Idempotent-Replayed"), err)
	}
	_ = sRespReplay.Body.Close()

	// Wait briefly for simulated installer & container startup to reach running
	deadline := time.Now().Add(4 * time.Second)
	reachedRunning := false
	for time.Now().Before(deadline) {
		gReq, _ := http.NewRequest(http.MethodGet, panelSrv.URL+"/api/external/v1/servers/by-external-id/sub_stripe_777", nil)
		gReq.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
		gResp, gErr := http.DefaultClient.Do(gReq)
		if gErr == nil && gResp.StatusCode == http.StatusOK {
			var cur struct {
				Status string `json:"status"`
			}
			_ = json.NewDecoder(gResp.Body).Decode(&cur)
			_ = gResp.Body.Close()
			if cur.Status == "running" {
				reachedRunning = true
				break
			}
		}
		time.Sleep(150 * time.Millisecond)
	}
	if !reachedRunning {
		t.Fatalf("server did not transition to running within timeout")
	}

	// Step D: Suspend Server via External API -> verifies Proxlane active tunnel slot is immediately freed!
	suspReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/external/v1/servers/"+createdSrv.ID+"/suspend", bytes.NewReader([]byte(`{"reason":"invoice_overdue"}`)))
	suspReq.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
	suspResp, err := http.DefaultClient.Do(suspReq)
	if err != nil || suspResp.StatusCode != http.StatusOK {
		t.Fatalf("suspend failed: status=%v err=%v", suspResp.StatusCode, err)
	}
	_ = suspResp.Body.Close()

	capReq, _ := http.NewRequest(http.MethodGet, panelSrv.URL+"/api/external/v1/capacity", nil)
	capReq.Header.Set("Authorization", "Bearer "+keyOut.PlainKey)
	capResp, err := http.DefaultClient.Do(capReq)
	if err != nil || capResp.StatusCode != http.StatusOK {
		t.Fatalf("capacity check failed")
	}
	var capData struct {
		Proxlane struct {
			ConcurrentTunnels struct {
				Used      int `json:"used"`
				Available int `json:"available"`
			} `json:"concurrent_tunnels"`
		} `json:"proxlane"`
	}
	_ = json.NewDecoder(capResp.Body).Decode(&capData)
	_ = capResp.Body.Close()
	if capData.Proxlane.ConcurrentTunnels.Used != 0 || capData.Proxlane.ConcurrentTunnels.Available != 3 {
		t.Fatalf("expected 0 used tunnels after suspend, got %+v", capData.Proxlane.ConcurrentTunnels)
	}

	// Step E: Verify Isolated External-Only Router blocks Web UI / Admin Login while serving /api/external/v1
	isolatedSrv := httptest.NewServer(api.NewExternalOnlyRouter(svcContainer))
	defer isolatedSrv.Close()

	blockedUI, err := http.Get(isolatedSrv.URL + "/api/v1/setup/status")
	if err != nil || blockedUI.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on isolated external listener for /api/v1/*, got %v", blockedUI.StatusCode)
	}
	_ = blockedUI.Body.Close()

	extHealth, err := http.Get(isolatedSrv.URL + "/api/external/v1/health")
	if err != nil || extHealth.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on isolated /api/external/v1/health, got %v", extHealth.StatusCode)
	}
	_ = extHealth.Body.Close()

	// Step F: Verify ActiveTunnels sync distinguishes Proxpanel's own `proxpanel-*` sessions from external Launcher/CLI sessions
	pxMock.SetActiveTunnelsForToken("pxl_plus_live_token_9999", []proxlane.RemoteActiveTunnel{
		{
			ID:          "tun_local_extapi",
			Protocol:    "http",
			PublicURL:   "https://panel-ext-api.proxlane.com",
			Hostname:    "panel-ext-api.proxlane.com",
			RemotePort:  443,
			ProfileName: "proxpanel-extapi/external-api",
			ConnectedAt: "2026-12-20T00:00:00.000Z",
		},
		{
			ID:          "tun_external_launcher",
			Protocol:    "tcp",
			PublicURL:   "tcp://laptop.tcp.proxlane.com:31234",
			Hostname:    "laptop.tcp.proxlane.com",
			RemotePort:  31234,
			ProfileName: "windows-launcher/dev-ssh",
			ConnectedAt: "2026-12-20T00:01:00.000Z",
		},
	})
	syncReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/admin/proxlane/sync", nil)
	for _, ck := range cookies {
		syncReq.AddCookie(ck)
	}
	syncResp, err := http.DefaultClient.Do(syncReq)
	if err != nil || syncResp.StatusCode != http.StatusOK {
		t.Fatalf("proxlane sync failed: status=%v err=%v", syncResp.StatusCode, err)
	}
	var syncOv struct {
		ExternalActiveTunnels int                       `json:"external_active_tunnels"`
		PanelListen           string                    `json:"panel_listen"`
		ExternalAPIListen     string                    `json:"external_api_listen"`
		ReservedEndpoints     []domain.ReservedEndpoint `json:"reserved_endpoints"`
	}
	_ = json.NewDecoder(syncResp.Body).Decode(&syncOv)
	_ = syncResp.Body.Close()
	if syncOv.ExternalActiveTunnels != 1 {
		t.Fatalf("expected external_active_tunnels=1 (excluding proxpanel-extapi), got %d", syncOv.ExternalActiveTunnels)
	}
	if syncOv.PanelListen != "127.0.0.1:8080" || syncOv.ExternalAPIListen != "127.0.0.1:8081" {
		t.Fatalf("unexpected publishing listeners: panel=%q, API=%q", syncOv.PanelListen, syncOv.ExternalAPIListen)
	}

	// Step G: Verify 3-mode Control-Plane Proxlane HTTP Tunnel (external_api -> full_panel -> off) & run Proxlane Doctor
	var reservedHTTPID string
	for _, ep := range syncOv.ReservedEndpoints {
		if ep.Protocol == "http" {
			reservedHTTPID = ep.ID
			break
		}
	}
	if reservedHTTPID == "" {
		t.Fatal("expected an HTTP reservation")
	}
	saveAddress, err := svcContainer.UpdateExternalAPITunnel(ctx, service.UpdateExternalAPITunnelInput{
		TargetSurface: "off", AssignmentMode: "reserved", ReservedEndpointID: &reservedHTTPID,
	})
	if err != nil || saveAddress.Enabled || saveAddress.ReservedEndpointID == nil || *saveAddress.ReservedEndpointID != reservedHTTPID {
		t.Fatalf("saving a fixed address while unpublished failed: tunnel=%+v err=%v", saveAddress, err)
	}

	extTunReq, _ := http.NewRequest(http.MethodPut, panelSrv.URL+"/api/v1/admin/proxlane/external-tunnel", bytes.NewReader([]byte(`{"enabled":true,"target_surface":"external_api","assignment_mode":"reserved"}`)))
	extTunReq.Header.Set("Content-Type", "application/json")
	for _, ck := range cookies {
		extTunReq.AddCookie(ck)
	}
	extTunResp, err := http.DefaultClient.Do(extTunReq)
	if err != nil || extTunResp.StatusCode != http.StatusOK {
		t.Fatalf("enable external api tunnel failed: status=%v err=%v", extTunResp.StatusCode, err)
	}
	_ = extTunResp.Body.Close()

	fullPanelReq, _ := http.NewRequest(http.MethodPut, panelSrv.URL+"/api/v1/admin/proxlane/external-tunnel", bytes.NewReader([]byte(`{"enabled":true,"target_surface":"full_panel","assignment_mode":"dynamic","expires_in":"24h"}`)))
	fullPanelReq.Header.Set("Content-Type", "application/json")
	for _, ck := range cookies {
		fullPanelReq.AddCookie(ck)
	}
	fullPanelResp, err := http.DefaultClient.Do(fullPanelReq)
	if err != nil || fullPanelResp.StatusCode != http.StatusOK {
		t.Fatalf("enable full panel tunnel failed: status=%v err=%v", fullPanelResp.StatusCode, err)
	}
	var fpOut struct {
		Tunnel struct {
			Enabled         bool   `json:"enabled"`
			TargetSurface   string `json:"target_surface"`
			LocalListenAddr string `json:"local_listen_addr"`
			ExpiresIn       string `json:"expires_in"`
		} `json:"external_api_tunnel"`
	}
	_ = json.NewDecoder(fullPanelResp.Body).Decode(&fpOut)
	_ = fullPanelResp.Body.Close()
	if !fpOut.Tunnel.Enabled || fpOut.Tunnel.TargetSurface != "full_panel" || fpOut.Tunnel.LocalListenAddr != "127.0.0.1:8080" || fpOut.Tunnel.ExpiresIn != "24h" {
		t.Fatalf("unexpected full_panel tunnel config: %+v", fpOut.Tunnel)
	}

	docReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/admin/proxlane/doctor", nil)
	for _, ck := range cookies {
		docReq.AddCookie(ck)
	}
	docResp, err := http.DefaultClient.Do(docReq)
	if err != nil || docResp.StatusCode != http.StatusOK {
		t.Fatalf("proxlane doctor failed: status=%v err=%v", docResp.StatusCode, err)
	}
	_ = docResp.Body.Close()

	// Step H: Verify Cron Schedule Creation + Manual Run + TOTP 2FA Lifecycle
	schedPayload := `{"name":"Daily Backup","cron_expr":"0 4 * * *","only_when_online":false,"is_active":true,"tasks":[{"action_type":"backup","payload":{"name":"CronBackup"},"delay_seconds":0}]}`
	schedReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/servers/"+createdSrv.ID+"/schedules", bytes.NewReader([]byte(schedPayload)))
	schedReq.Header.Set("Content-Type", "application/json")
	for _, ck := range cookies {
		schedReq.AddCookie(ck)
	}
	schedResp, err := http.DefaultClient.Do(schedReq)
	if err != nil || schedResp.StatusCode != http.StatusCreated {
		t.Fatalf("create schedule failed: status=%v err=%v", schedResp.StatusCode, err)
	}
	_ = schedResp.Body.Close()

	totpSetupReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/auth/totp/setup", nil)
	for _, ck := range cookies {
		totpSetupReq.AddCookie(ck)
	}
	totpSetupResp, err := http.DefaultClient.Do(totpSetupReq)
	if err != nil || totpSetupResp.StatusCode != http.StatusOK {
		t.Fatalf("totp setup failed: status=%v err=%v", totpSetupResp.StatusCode, err)
	}
	var totpData struct {
		Secret string `json:"secret"`
	}
	_ = json.NewDecoder(totpSetupResp.Body).Decode(&totpData)
	_ = totpSetupResp.Body.Close()

	code, err := security.GenerateTOTPCodeAt(totpData.Secret, time.Now().UTC())
	if err != nil {
		t.Fatalf("generate totp code: %v", err)
	}
	totpEnReq, _ := http.NewRequest(http.MethodPost, panelSrv.URL+"/api/v1/auth/totp/enable", bytes.NewReader([]byte(`{"code":"`+code+`"}`)))
	totpEnReq.Header.Set("Content-Type", "application/json")
	for _, ck := range cookies {
		totpEnReq.AddCookie(ck)
	}
	totpEnResp, err := http.DefaultClient.Do(totpEnReq)
	if err != nil || totpEnResp.StatusCode != http.StatusOK {
		t.Fatalf("totp enable failed: status=%v err=%v", totpEnResp.StatusCode, err)
	}
	_ = totpEnResp.Body.Close()

	// Login without TOTP code must return 401 TOTP_REQUIRED
	loginNo2FA, _ := http.Post(panelSrv.URL+"/api/v1/auth/login", "application/json", bytes.NewReader([]byte(`{"identifier":"owner","password":"AdminPass123!"}`)))
	if loginNo2FA.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 when TOTP code omitted, got %d", loginNo2FA.StatusCode)
	}
	_ = loginNo2FA.Body.Close()

	// Login with valid TOTP code must return 200 OK
	loginWith2FA, _ := http.Post(panelSrv.URL+"/api/v1/auth/login", "application/json", bytes.NewReader([]byte(`{"identifier":"owner","password":"AdminPass123!","totp_code":"`+code+`"}`)))
	if loginWith2FA.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with valid TOTP code, got %d", loginWith2FA.StatusCode)
	}
	_ = loginWith2FA.Body.Close()
}
