package icons

import "testing"

func TestCandidateSlugs(t *testing.T) {
	cases := []struct {
		input string
		first string
	}{
		{"Immich", "immich"},
		{"Komga", "komga"},
		{"Proxmox VE", "proxmox"},
		{"AdGuard Home", "adguard-home"},
		{"PiHole", "pi-hole"},
	}

	for _, tc := range cases {
		got := CandidateSlugs(tc.input)
		if len(got) == 0 || got[0] != tc.first {
			t.Errorf("CandidateSlugs(%q) = %v, want first=%q", tc.input, got, tc.first)
		}
	}
}

func TestSecurityValidation(t *testing.T) {
	badInputs := []string{
		"../etc/passwd",
		"foo/bar",
		"http://evil.com/x.svg",
		"a..b",
		"",
	}
	for _, bad := range badInputs {
		if IsValidSlug(bad) {
			t.Errorf("IsValidSlug(%q) should be false", bad)
		}
	}

	if isSafeSVG([]byte(`<svg><script>alert(1)</script></svg>`)) {
		t.Error("SVG with <script> must be rejected")
	}
	if !isSafeSVG([]byte(`<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>`)) {
		t.Error("valid SVG should be accepted")
	}
}
