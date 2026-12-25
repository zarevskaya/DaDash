package sysinfo

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"

	"dashdash/internal/widgets"
)

// Provider expose les métriques système de l'hôte Linux (CPU, RAM, Disque, Uptime, Load)
// et, si /var/run/docker.sock est monté en lecture seule, le résumé des conteneurs Docker.
type Provider struct {
	dataDir string
}

func New(dataDir string) *Provider {
	return &Provider{dataDir: dataDir}
}

func (p *Provider) Type() string { return "sysinfo" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "sysinfo",
		Name:               "Santé Serveur & Docker",
		Description:        "CPU, RAM, Disque, Uptime du serveur hôte et statut des conteneurs Docker (si socket monté).",
		Icon:               "cpu",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 10,
		Fields: []widgets.ConfigField{
			{Key: "show_cpu", Label: "Afficher CPU & charge", Type: "boolean", Default: true},
			{Key: "show_ram", Label: "Afficher la RAM", Type: "boolean", Default: true},
			{Key: "show_disk", Label: "Afficher l'espace disque", Type: "boolean", Default: true},
			{Key: "show_docker", Label: "Afficher le résumé Docker (si /var/run/docker.sock monté)", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"show_cpu":             true,
		"show_ram":             true,
		"show_disk":            true,
		"show_docker":          true,
		"refresh_interval_sec": 30,
	}
}

func (p *Provider) FetchData(ctx context.Context, _ widgets.FetchRequest) (any, error) {
	cpuPct := readCPUPercent(ctx)
	memUsed, memTotal, memPct := readMemInfo()
	diskPath := p.dataDir
	if diskPath == "" {
		diskPath = "/"
	}
	diskUsed, diskTotal, diskPct := readDiskUsage(diskPath)
	uptimeSec := readUptime()
	loadAvg := readLoadAvg()
	hostname, _ := os.Hostname()

	dockerStats := readDockerSummary(ctx)

	return map[string]any{
		"hostname":         hostname,
		"cpu_pct":          cpuPct,
		"load_avg":         loadAvg,
		"mem_used_human":   formatBytes(memUsed),
		"mem_total_human":  formatBytes(memTotal),
		"mem_pct":          memPct,
		"disk_used_human":  formatBytes(diskUsed),
		"disk_total_human": formatBytes(diskTotal),
		"disk_pct":         diskPct,
		"uptime_sec":       uptimeSec,
		"docker":           dockerStats,
	}, nil
}

func readCPUPercent(ctx context.Context) float64 {
	idle1, total1, ok1 := readCPUStat()
	if !ok1 {
		return 0
	}
	select {
	case <-time.After(180 * time.Millisecond):
	case <-ctx.Done():
		return 0
	}
	idle2, total2, ok2 := readCPUStat()
	if !ok2 || total2 <= total1 {
		return 0
	}
	deltaIdle := float64(idle2 - idle1)
	deltaTotal := float64(total2 - total1)
	pct := (1.0 - deltaIdle/deltaTotal) * 100.0
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return pct
}

func readCPUStat() (uint64, uint64, bool) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return 0, 0, false
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return 0, 0, false
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0, false
	}
	var total, idle uint64
	for i := 1; i < len(fields); i++ {
		v, err := strconv.ParseUint(fields[i], 10, 64)
		if err != nil {
			continue
		}
		total += v
		if i == 4 || i == 5 { // idle + iowait
			idle += v
		}
	}
	return idle, total, true
}

func readMemInfo() (uint64, uint64, float64) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0, 0
	}
	defer f.Close()
	var totalKB, availKB uint64
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "MemTotal:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				totalKB, _ = strconv.ParseUint(fields[1], 10, 64)
			}
		} else if strings.HasPrefix(line, "MemAvailable:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				availKB, _ = strconv.ParseUint(fields[1], 10, 64)
			}
		}
	}
	if totalKB == 0 {
		return 0, 0, 0
	}
	usedKB := totalKB - availKB
	pct := (float64(usedKB) / float64(totalKB)) * 100.0
	return usedKB * 1024, totalKB * 1024, pct
}

func readDiskUsage(path string) (uint64, uint64, float64) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		if err2 := syscall.Statfs("/", &st); err2 != nil {
			return 0, 0, 0
		}
	}
	total := st.Blocks * uint64(st.Bsize)
	avail := st.Bavail * uint64(st.Bsize)
	if total == 0 {
		return 0, 0, 0
	}
	used := total - avail
	return used, total, (float64(used) / float64(total)) * 100.0
}

func readUptime() int64 {
	b, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return 0
	}
	f, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return 0
	}
	return int64(f)
}

func readLoadAvg() string {
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return ""
	}
	fields := strings.Fields(string(b))
	if len(fields) < 3 {
		return ""
	}
	return fmt.Sprintf("%s · %s · %s", fields[0], fields[1], fields[2])
}

func readDockerSummary(ctx context.Context) map[string]any {
	sock := "/var/run/docker.sock"
	if _, err := os.Stat(sock); err != nil {
		return map[string]any{"available": false}
	}

	client := &http.Client{
		Timeout: 2 * time.Second,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", sock)
			},
		},
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker/containers/json?all=true", nil)
	if err != nil {
		return map[string]any{"available": false}
	}
	resp, err := client.Do(req)
	if err != nil {
		return map[string]any{"available": false}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return map[string]any{"available": false}
	}

	var containers []struct {
		State  string `json:"State"`
		Status string `json:"Status"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&containers); err != nil {
		return map[string]any{"available": false}
	}

	running, stopped, unhealthy := 0, 0, 0
	for _, c := range containers {
		if c.State == "running" {
			running++
			if strings.Contains(strings.ToLower(c.Status), "unhealthy") {
				unhealthy++
			}
		} else {
			stopped++
		}
	}

	return map[string]any{
		"available": true,
		"total":     len(containers),
		"running":   running,
		"stopped":   stopped,
		"unhealthy": unhealthy,
	}
}

func formatBytes(b uint64) string {
	const unit = 1024.0
	f := float64(b)
	if f < unit {
		return fmt.Sprintf("%.0f o", f)
	}
	div, exp := unit, 0
	for n := f / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	suffixes := []string{"Ko", "Mo", "Go", "To", "Po"}
	if exp >= len(suffixes) {
		exp = len(suffixes) - 1
	}
	return fmt.Sprintf("%.1f %s", f/div, suffixes[exp])
}
