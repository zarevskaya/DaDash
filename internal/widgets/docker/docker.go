package docker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

const socketPath = "/var/run/docker.sock"

// Provider liste les conteneurs Docker via /var/run/docker.sock et permet start/stop/restart.
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "docker" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "docker",
		Name:               "Conteneurs Docker",
		Description:        "Liste complète des conteneurs Docker avec statut en direct et boutons start/stop/restart (requiert /var/run/docker.sock).",
		Icon:               "box",
		DefaultColSpan:     6,
		DefaultCacheTTLSec: 10,
		Fields: []widgets.ConfigField{
			{Key: "show_stopped", Label: "Afficher les conteneurs arrêtés", Type: "boolean", Default: true},
			{Key: "allow_controls", Label: "Afficher les boutons start/stop/restart", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_stopped":         true,
		"allow_controls":       true,
		"refresh_interval_sec": 30,
	}
}

type ContainerDTO struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Image  string `json:"image"`
	State  string `json:"state"`
	Status string `json:"status"`
}

func NewClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", socketPath)
			},
		},
	}
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if _, err := os.Stat(socketPath); err != nil {
		return map[string]any{
			"available":  false,
			"containers": []ContainerDTO{},
			"message":    "Montez /var/run/docker.sock dans docker-compose.yml pour activer le contrôle Docker.",
		}, nil
	}

	client := NewClient(3 * time.Second)
	hreq, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker/containers/json?all=true", nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(hreq)
	if err != nil {
		return nil, fmt.Errorf("socket Docker inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("docker API HTTP %d", resp.StatusCode)
	}

	var raw []struct {
		ID     string   `json:"Id"`
		Names  []string `json:"Names"`
		Image  string   `json:"Image"`
		State  string   `json:"State"`
		Status string   `json:"Status"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}

	showStopped := true
	if v, ok := req.Config["show_stopped"].(bool); ok {
		showStopped = v
	}

	list := make([]ContainerDTO, 0, len(raw))
	running, stopped := 0, 0
	for _, c := range raw {
		if c.State == "running" {
			running++
		} else {
			stopped++
			if !showStopped {
				continue
			}
		}
		name := c.ID
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		shortID := c.ID
		if len(shortID) > 12 {
			shortID = shortID[:12]
		}
		list = append(list, ContainerDTO{
			ID:     shortID,
			Name:   name,
			Image:  c.Image,
			State:  c.State,
			Status: c.Status,
		})
	}
	sort.Slice(list, func(i, j int) bool {
		return list[i].Name < list[j].Name
	})

	return map[string]any{
		"available":  true,
		"total":      len(raw),
		"running":    running,
		"stopped":    stopped,
		"containers": list,
	}, nil
}

// FetchLogs reads the last `tail` lines of stdout/stderr from a Docker container (read-only).
func FetchLogs(ctx context.Context, containerID string, tail int) (string, error) {
	if _, err := os.Stat(socketPath); err != nil {
		return "", errors.New("socket Docker non monté")
	}
	if containerID == "" || strings.ContainsAny(containerID, "/\\?#&") {
		return "", errors.New("identifiant de conteneur invalide")
	}
	if tail <= 0 || tail > 500 {
		tail = 100
	}
	client := NewClient(5 * time.Second)
	u := fmt.Sprintf("http://docker/containers/%s/logs?stdout=1&stderr=1&tail=%d", containerID, tail)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("docker HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return "", err
	}
	// Strip Docker multiplexed 8-byte stream headers when present.
	var out strings.Builder
	i := 0
	for i < len(raw) {
		if i+8 <= len(raw) && (raw[i] == 1 || raw[i] == 2) && raw[i+1] == 0 && raw[i+2] == 0 && raw[i+3] == 0 {
			size := int(raw[i+4])<<24 | int(raw[i+5])<<16 | int(raw[i+6])<<8 | int(raw[i+7])
			i += 8
			if size < 0 || i+size > len(raw) {
				out.Write(raw[i:])
				break
			}
			out.Write(raw[i : i+size])
			i += size
			continue
		}
		out.Write(raw[i:])
		break
	}
	return out.String(), nil
}

// PerformAction exécute start, stop ou restart sur un conteneur Docker.
func PerformAction(ctx context.Context, containerID, action string) error {
	if _, err := os.Stat(socketPath); err != nil {
		return errors.New("socket Docker non monté")
	}
	if containerID == "" || strings.ContainsAny(containerID, "/\\?#&") {
		return errors.New("identifiant de conteneur invalide")
	}
	switch action {
	case "start", "stop", "restart":
	default:
		return errors.New("action non autorisée")
	}

	client := NewClient(15 * time.Second)
	u := fmt.Sprintf("http://docker/containers/%s/%s", containerID, action)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("docker HTTP %d", resp.StatusCode)
	}
	return nil
}
