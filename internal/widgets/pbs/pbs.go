package pbs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"dashdash/internal/widgets"
	"dashdash/internal/widgets/customapi"
)

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "pbs" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "pbs",
		Name:                "Proxmox Backup Server",
		Description:         "Datastores, espace disque utilisé et statut des dernières tâches de sauvegarde PBS.",
		Icon:                "hard-drive",
		RequiresIntegration: true,
		IntegrationType:     "proxmox-backup-server",
		DefaultColSpan:      6,
		DefaultCacheTTLSec:  120,
		Fields: []widgets.ConfigField{
			{Key: "show_datastores", Label: "Afficher les datastores et l'espace disque", Type: "boolean", Default: true},
			{Key: "show_tasks", Label: "Afficher les dernières tâches de sauvegarde", Type: "boolean", Default: true},
			{Key: "recent_limit", Label: "Nombre de tâches affichées", Type: "select", Options: []string{"3", "5", "8"}, Default: "5"},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_datastores": true,
		"show_tasks":      true,
		"recent_limit":    "5",
	}
}

type datastoreResp struct {
	Data []struct {
		Store string `json:"store"`
		Used  int64  `json:"used"`
		Avail int64  `json:"avail"`
		Total int64  `json:"total"`
	} `json:"data"`
}

type tasksResp struct {
	Data []struct {
		WorkerType string `json:"worker_type"`
		WorkerID   string `json:"worker_id"`
		Status     string `json:"status"`
		StartTime  int64  `json:"starttime"`
		EndTime    int64  `json:"endtime"`
	} `json:"data"`
}

type datastoreOut struct {
	Name      string  `json:"name"`
	UsedHuman string  `json:"used_human"`
	TotalHuman string `json:"total_human"`
	UsedPct   float64 `json:"used_pct"`
}

type taskOut struct {
	Type   string `json:"type"`
	Target string `json:"target"`
	Status string `json:"status"`
	OK     bool   `json:"ok"`
	Time   string `json:"time"`
}

func decodeViaJSON(raw any, dst any) error {
	b, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration Proxmox Backup Server associée")
	}

	ic := *req.Integration
	if ic.AuthType == "" || ic.AuthType == "none" {
		if ic.Secret != "" {
			ic.AuthType = "header"
			ic.AuthHeader = "Authorization"
			ic.AuthPrefix = "PBSAPIToken="
		}
	}

	rawDS, err := customapi.FetchJSON(ctx, &ic, "/api2/json/status/datastore-usage")
	if err != nil {
		return nil, fmt.Errorf("PBS datastore-usage: %w", err)
	}
	var dsResp datastoreResp
	if err := decodeViaJSON(rawDS, &dsResp); err != nil {
		return nil, fmt.Errorf("décodage datastores PBS: %w", err)
	}

	datastores := make([]datastoreOut, 0, len(dsResp.Data))
	var totalUsed, totalCap int64
	for _, d := range dsResp.Data {
		tot := d.Total
		if tot <= 0 {
			tot = d.Used + d.Avail
		}
		totalUsed += d.Used
		totalCap += tot
		pct := 0.0
		if tot > 0 {
			pct = (float64(d.Used) * 100) / float64(tot)
		}
		datastores = append(datastores, datastoreOut{
			Name:       d.Store,
			UsedHuman:  formatBytes(d.Used),
			TotalHuman: formatBytes(tot),
			UsedPct:    pct,
		})
	}

	tasks := make([]taskOut, 0, 8)
	failedCount := 0
	if rawTasks, err := customapi.FetchJSON(ctx, &ic, "/api2/json/nodes/localhost/tasks?limit=8"); err == nil {
		var tr tasksResp
		if decodeViaJSON(rawTasks, &tr) == nil {
			for _, tk := range tr.Data {
				st := strings.TrimSpace(tk.Status)
				ok := st == "" || strings.EqualFold(st, "OK")
				if !ok {
					failedCount++
				}
				ts := ""
				if tk.StartTime > 0 {
					ts = time.Unix(tk.StartTime, 0).Format("02/01 15:04")
				}
				tasks = append(tasks, taskOut{
					Type:   tk.WorkerType,
					Target: tk.WorkerID,
					Status: st,
					OK:     ok,
					Time:   ts,
				})
			}
		}
	}

	return map[string]any{
		"status":           "online",
		"datastores_count": len(datastores),
		"used_human":       formatBytes(totalUsed),
		"total_human":      formatBytes(totalCap),
		"failed_tasks":     failedCount,
		"datastores":       datastores,
		"tasks":            tasks,
		"base_url":         strings.TrimRight(req.Integration.BaseURL, "/"),
	}, nil
}

func formatBytes(b int64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d o", b)
	}
	div, exp := int64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	suffixes := []string{"Ko", "Mo", "Go", "To", "Po"}
	if exp >= len(suffixes) {
		exp = len(suffixes) - 1
	}
	return fmt.Sprintf("%.1f %s", float64(b)/float64(div), suffixes[exp])
}
