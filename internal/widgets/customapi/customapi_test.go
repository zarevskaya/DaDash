package customapi

import (
	"encoding/json"
	"net/http"
	"testing"

	"dashdash/internal/widgets"
)

func TestMediaBrowserAuthHeader(t *testing.T) {
	req, _ := http.NewRequest(http.MethodGet, "http://192.168.1.62:8096/Items/Counts", nil)
	ic := &widgets.IntegrationConfig{
		AuthType:   "header",
		AuthHeader: "Authorization",
		AuthPrefix: "MediaBrowser Token=",
		Secret:     "abc123",
	}
	applyAuthHeader(req, ic)
	got := req.Header.Get("Authorization")
	want := `MediaBrowser Token="abc123"`
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}

func TestExtractPathAndFormat(t *testing.T) {
	raw := `{"MovieCount":142,"SeriesCount":28,"data":[{"node":"pve","cpu":0.235}],"items":[1,2,3,4]}`
	var obj any
	if err := json.Unmarshal([]byte(raw), &obj); err != nil {
		t.Fatal(err)
	}

	if v, ok := ExtractPath(obj, "MovieCount"); !ok || v.(float64) != 142 {
		t.Fatalf("expected 142, got %v (ok=%v)", v, ok)
	}
	if v, ok := ExtractPath(obj, "data.0.node"); !ok || v != "pve" {
		t.Fatalf("expected pve, got %v", v)
	}
	if v, ok := ExtractPath(obj, "items.$len"); !ok || v.(float64) != 4 {
		t.Fatalf("expected len 4, got %v", v)
	}

	cpuVal, ok := ExtractPath(obj, "data.0.cpu")
	if !ok {
		t.Fatal("missing cpu")
	}
	disp, pct := FormatValue(cpuVal, true, "percent", "")
	if disp != "23.5%" || pct < 23.4 || pct > 23.6 {
		t.Fatalf("expected 23.5%%, got %q (%v)", disp, pct)
	}
}
