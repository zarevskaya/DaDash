package config

import (
	"testing"
)

func TestLoadAndTrustedProxies(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("DATA_DIR", "")
	t.Setenv("TZ", "")
	t.Setenv("WIDGET_TIMEOUT_SEC", "12")
	t.Setenv("TRUSTED_PROXIES", "127.0.0.1, 172.16.0.0/12")

	cfg := Load()
	if cfg.Port != "8080" {
		t.Fatalf("Port = %q, want 8080", cfg.Port)
	}
	if cfg.TZ != "Europe/Paris" {
		t.Fatalf("TZ = %q, want Europe/Paris", cfg.TZ)
	}
	if cfg.RequestTimeout.Seconds() != 12 {
		t.Fatalf("RequestTimeout = %v, want 12s", cfg.RequestTimeout)
	}
	if !IsTrustedProxy("127.0.0.1:54321", cfg.TrustedProxies) {
		t.Fatal("expected 127.0.0.1 to be trusted")
	}
	if !IsTrustedProxy("172.20.0.2:8080", cfg.TrustedProxies) {
		t.Fatal("expected 172.20.0.2 to match CIDR 172.16.0.0/12")
	}
	if IsTrustedProxy("203.0.113.9:8080", cfg.TrustedProxies) {
		t.Fatal("expected public IP not to be trusted")
	}
	if IsTrustedProxy("127.0.0.1:80", nil) {
		t.Fatal("expected empty trusted list to reject all")
	}
}
