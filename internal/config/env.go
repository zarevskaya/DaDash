package config

import (
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Config regroupe les variables d'environnement de l'application.
type Config struct {
	Port           string
	DataDir        string
	IconsDir       string
	DBPath         string
	MasterKey      string
	TZ             string
	RequestTimeout time.Duration
	TrustedProxies []string
}

// Load lit la configuration depuis l'environnement avec des valeurs par défaut sûres.
func Load() *Config {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	dataDir := strings.TrimSpace(os.Getenv("DATA_DIR"))
	if dataDir == "" {
		dataDir = "/app/data"
	}

	tz := strings.TrimSpace(os.Getenv("TZ"))
	if tz == "" {
		tz = "Europe/Paris"
	}

	timeoutSec := 5
	if v := strings.TrimSpace(os.Getenv("WIDGET_TIMEOUT_SEC")); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed >= 1 && parsed <= 30 {
			timeoutSec = parsed
		}
	}

	var trustedProxies []string
	if raw := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if p := strings.TrimSpace(part); p != "" {
				trustedProxies = append(trustedProxies, p)
			}
		}
	}

	return &Config{
		Port:           port,
		DataDir:        dataDir,
		IconsDir:       filepath.Join(dataDir, "icons"),
		DBPath:         filepath.Join(dataDir, "dashboard.db"),
		MasterKey:      strings.TrimSpace(os.Getenv("DASHBOARD_MASTER_KEY")),
		TZ:             tz,
		RequestTimeout: time.Duration(timeoutSec) * time.Second,
		TrustedProxies: trustedProxies,
	}
}

// IsTrustedProxy vérifie si remoteAddr (host:port ou IP) appartient à la liste TrustedProxies.
func IsTrustedProxy(remoteAddr string, trusted []string) bool {
	if len(trusted) == 0 {
		return false
	}
	host := remoteAddr
	if h, _, err := net.SplitHostPort(remoteAddr); err == nil {
		host = h
	}
	ip := net.ParseIP(strings.TrimSpace(host))
	if ip == nil {
		return false
	}
	for _, entry := range trusted {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			if _, cidr, err := net.ParseCIDR(entry); err == nil && cidr.Contains(ip) {
				return true
			}
		} else if pip := net.ParseIP(entry); pip != nil && pip.Equal(ip) {
			return true
		}
	}
	return false
}
