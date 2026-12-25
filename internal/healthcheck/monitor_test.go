package healthcheck

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckOneStatuses(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer okSrv.Close()

	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer authSrv.Close()

	headFallbackSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer headFallbackSrv.Close()

	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer errSrv.Close()

	mon := NewMonitor(nil)
	ctx := context.Background()

	tests := []struct {
		name     string
		url      string
		wantSt   string
		wantCode int
		wantErr  string
	}{
		{"ok 200", okSrv.URL, "up", 200, ""},
		{"auth 401 is up", authSrv.URL, "up", 401, ""},
		{"head 405 falls back to get 200", headFallbackSrv.URL, "up", 200, ""},
		{"502 is down", errSrv.URL, "down", 502, "HTTP 502"},
		{"invalid url", "not-a-url", "down", 0, "URL invalide"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			st := mon.checkOne(ctx, target{id: tc.name, name: tc.name, url: tc.url})
			if st.Status != tc.wantSt {
				t.Fatalf("status: got %q, want %q (err=%q)", st.Status, tc.wantSt, st.Error)
			}
			if st.HTTPCode != tc.wantCode {
				t.Fatalf("http_code: got %d, want %d", st.HTTPCode, tc.wantCode)
			}
			if st.Error != tc.wantErr {
				t.Fatalf("error: got %q, want %q", st.Error, tc.wantErr)
			}
			if st.LastCheck == "" {
				t.Fatal("expected non-empty last_check")
			}
		})
	}
}

func TestFormatNetErrorClean(t *testing.T) {
	cases := []struct {
		in   error
		want string
	}{
		{errors.New(`Head "https://foo.local": dial tcp 1.2.3.4:443: i/o timeout`), "Délai dépassé"},
		{errors.New(`Head "https://foo.local": dial tcp 1.2.3.4:80: connect: connection refused`), "Connexion refusée"},
		{errors.New(`Head "https://foo.local": dial tcp: lookup foo.local: no such host`), "DNS introuvable"},
		{errors.New(`Head "https://foo.local": x509: certificate signed by unknown authority`), "Erreur certificat TLS"},
		{errors.New(`Head "https://foo.local": custom boom`), "custom boom"},
	}
	for _, tc := range cases {
		got := formatNetError(tc.in)
		if got != tc.want {
			t.Fatalf("formatNetError(%q) = %q, want %q", tc.in.Error(), got, tc.want)
		}
	}
}
