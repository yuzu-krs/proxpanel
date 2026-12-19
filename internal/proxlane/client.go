package proxlane

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/yuzu-krs/proxpanel/internal/domain"
)

type OverviewResponse struct {
	Account struct {
		ID     string `json:"id"`
		Plan   string `json:"plan"`
		Status string `json:"status"`
	} `json:"account"`
	Limits struct {
		ConcurrentTunnels   int   `json:"concurrent_tunnels"`
		ReservedHTTP        int   `json:"reserved_http"`
		ReservedTCP         int   `json:"reserved_tcp"`
		ReservedUDP         int   `json:"reserved_udp"`
		UDPAllowed          bool  `json:"udp_allowed"`
		BandwidthLimitBytes int64 `json:"bandwidth_limit_bytes"`
	} `json:"limits"`
	Usage struct {
		ActiveTunnelsTotal int   `json:"active_tunnels_total"`
		BandwidthUsedBytes int64 `json:"bandwidth_used_bytes"`
		PeriodResetsAt     string `json:"period_resets_at"`
	} `json:"usage"`
	ReservedEndpoints []RemoteEndpoint `json:"reserved_endpoints"`
}

type RemoteEndpoint struct {
	ID         string `json:"id"`
	Protocol   string `json:"protocol"`
	Subdomain  string `json:"subdomain"`
	RemotePort int    `json:"remote_port"`
	PublicHost string `json:"public_host"`
}

type Client struct {
	baseURL    string
	httpClient *http.Client
}

func NewClient(baseURL string, httpClient *http.Client) *Client {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if baseURL == "" {
		baseURL = "https://proxlane.com"
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 10 * time.Second}
	}
	return &Client{baseURL: baseURL, httpClient: httpClient}
}

func (c *Client) BaseURL() string {
	return c.baseURL
}

func (c *Client) GetOverview(ctx context.Context, agentToken string) (*OverviewResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/api/v1/agent/overview", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(agentToken))
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, domain.NewError(502, "PROXLANE_API_UNAVAILABLE", "Proxlane API へ接続できませんでした。", map[string]any{"cause": err.Error()})
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, domain.NewError(401, "PROXLANE_AUTH_INVALID", "Proxlane Automation Token が無効または失効しています。", nil)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, domain.NewError(502, "PROXLANE_API_ERROR", fmt.Sprintf("Proxlane API がステータス %d を返しました。", resp.StatusCode), nil)
	}

	var out OverviewResponse
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("proxlane: decode overview: %w", err)
	}
	return &out, nil
}

func (c *Client) ReserveEndpoint(ctx context.Context, agentToken, protocol, subdomain string) (*RemoteEndpoint, error) {
	payload, _ := json.Marshal(map[string]any{
		"protocol":  protocol,
		"subdomain": subdomain,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/v1/agent/endpoints", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(agentToken))
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, domain.NewError(502, "PROXLANE_API_UNAVAILABLE", "Proxlane API へ接続できませんでした。", nil)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))

	if resp.StatusCode == http.StatusConflict {
		return nil, domain.ErrConflict("PROXLANE_ENDPOINT_LIMIT_REACHED", "契約プランの予約固定エンドポイント上限に達しています。", nil)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, domain.NewError(502, "PROXLANE_API_ERROR", fmt.Sprintf("エンドポイント予約に失敗しました (HTTP %d)", resp.StatusCode), nil)
	}

	var out RemoteEndpoint
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) ReleaseEndpoint(ctx context.Context, agentToken, remoteID string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, c.baseURL+"/api/v1/agent/endpoints/"+remoteID, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(agentToken))
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 && resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("proxlane: delete endpoint HTTP %d", resp.StatusCode)
	}
	return nil
}

// ResolveCLIBinary finds the pre-installed proxlane CLI path, or uses the built-in mock-proxlane subcommand when mockMode is active.
func ResolveCLIBinary(explicitPath string, mockMode bool) (bin string, baseArgs []string) {
	if trimmed := strings.TrimSpace(explicitPath); trimmed != "" {
		return trimmed, nil
	}
	if mockMode {
		if self, err := os.Executable(); err == nil {
			return self, []string{"mock-proxlane"}
		}
	}
	if p, err := exec.LookPath("proxlane"); err == nil {
		return p, nil
	}
	return "proxlane", nil
}

// DetectCLIVersion executes `<proxlane> version` with auto-update disabled.
func DetectCLIVersion(ctx context.Context, bin string, baseArgs []string) string {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	args := append(append([]string{}, baseArgs...), "version")
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Env = append(os.Environ(), "PROXLANE_NO_AUTO_UPDATE=1")
	out, err := cmd.CombinedOutput()
	if err != nil {
		if len(baseArgs) > 0 && baseArgs[0] == "mock-proxlane" {
			return "v0.1.76-mock"
		}
		return "not-detected"
	}
	line := strings.TrimSpace(strings.Split(string(out), "\n")[0])
	if line == "" {
		return "installed"
	}
	return line
}
