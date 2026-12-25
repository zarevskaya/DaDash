package proxmox

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

// Provider prépare l'intégration V2 Infrastructure / Proxmox VE via API Token.
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "proxmox" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "proxmox",
		Name:                "Proxmox VE (V2)",
		Description:         "Supervision des nœuds, VMs/LXC, CPU et RAM via l'API REST Proxmox VE.",
		Icon:                "server",
		RequiresIntegration: true,
		IntegrationType:     "proxmox",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  60,
		PreviewOnly:         true,
		Fields: []widgets.ConfigField{
			{Key: "node_filter", Label: "Filtrer sur un nœud (optionnel)", Type: "text", Placeholder: "pve"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{"node_filter": ""}
}

type pveNodesResp struct {
	Data []struct {
		Node   string  `json:"node"`
		Status string  `json:"status"`
		CPU    float64 `json:"cpu"`
		MaxCPU int     `json:"maxcpu"`
		Mem    int64   `json:"mem"`
		MaxMem int64   `json:"maxmem"`
		Uptime int64   `json:"uptime"`
	} `json:"data"`
}

type pveResourcesResp struct {
	Data []struct {
		Type   string `json:"type"` // qemu, lxc, node, storage
		Status string `json:"status"`
		Node   string `json:"node"`
	} `json:"data"`
}

// FetchData interroge l'API REST Proxmox VE avec Authorization: PVEAPIToken=<USER@REALM!TOKENID=UUID>.
func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Proxmox VE configurée")
	}
	baseURL := strings.TrimRight(req.Integration.BaseURL, "/")
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: req.Integration.SkipTLSVerify}, //nolint:gosec
		},
	}

	var nodesResp pveNodesResp
	if err := doPVE(ctx, client, baseURL+"/api2/json/nodes", req.Integration.Secret, &nodesResp); err != nil {
		return nil, fmt.Errorf("Proxmox VE inaccessible: %w", err)
	}

	var resResp pveResourcesResp
	_ = doPVE(ctx, client, baseURL+"/api2/json/cluster/resources", req.Integration.Secret, &resResp)

	nodeFilter, _ := req.Config["node_filter"].(string)
	nodeFilter = strings.TrimSpace(nodeFilter)

	vmsRunning, vmsTotal, lxcRunning, lxcTotal := 0, 0, 0, 0
	for _, r := range resResp.Data {
		if nodeFilter != "" && r.Node != nodeFilter {
			continue
		}
		switch r.Type {
		case "qemu":
			vmsTotal++
			if r.Status == "running" {
				vmsRunning++
			}
		case "lxc":
			lxcTotal++
			if r.Status == "running" {
				lxcRunning++
			}
		}
	}

	type nodeSummary struct {
		Name   string  `json:"name"`
		Status string  `json:"status"`
		CPUPct float64 `json:"cpu_pct"`
		MemPct float64 `json:"mem_pct"`
		Uptime int64   `json:"uptime"`
	}
	var nodes []nodeSummary
	for _, n := range nodesResp.Data {
		if nodeFilter != "" && n.Node != nodeFilter {
			continue
		}
		memPct := 0.0
		if n.MaxMem > 0 {
			memPct = (float64(n.Mem) / float64(n.MaxMem)) * 100
		}
		nodes = append(nodes, nodeSummary{
			Name:   n.Node,
			Status: n.Status,
			CPUPct: n.CPU * 100,
			MemPct: memPct,
			Uptime: n.Uptime,
		})
	}

	return map[string]any{
		"status":      "online",
		"nodes":       nodes,
		"vms_running": vmsRunning,
		"vms_total":   vmsTotal,
		"lxc_running": lxcRunning,
		"lxc_total":   lxcTotal,
	}, nil
}

func doPVE(ctx context.Context, client *http.Client, endpoint, token string, dst any) error {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	r.Header.Set("Accept", "application/json")
	if token != "" {
		headerVal := token
		if !strings.HasPrefix(token, "PVEAPIToken=") {
			headerVal = "PVEAPIToken=" + token
		}
		r.Header.Set("Authorization", headerVal)
	}
	resp, err := client.Do(r)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(dst)
}
