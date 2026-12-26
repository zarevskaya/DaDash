package weather

import "testing"

func TestDescribeWMOAndMood(t *testing.T) {
	cases := []struct {
		code     int
		isDay    bool
		wantIcon string
		wantMood string
	}{
		{0, true, "sun", "clear-day"},
		{0, false, "moon", "clear-night"},
		{2, true, "cloud-sun", "partly-day"},
		{2, false, "cloud-moon", "partly-night"},
		{3, true, "cloud", "cloudy"},
		{45, true, "cloud-fog", "fog"},
		{61, true, "cloud-rain", "rain"},
		{73, true, "cloud-snow", "snow"},
		{95, false, "cloud-lightning", "storm"},
	}
	for _, tc := range cases {
		_, icon := describeWMO(tc.code, tc.isDay)
		if icon != tc.wantIcon {
			t.Errorf("describeWMO(%d, %v) icon = %q, want %q", tc.code, tc.isDay, icon, tc.wantIcon)
		}
		mood := weatherMood(tc.code, tc.isDay)
		if mood != tc.wantMood {
			t.Errorf("weatherMood(%d, %v) = %q, want %q", tc.code, tc.isDay, mood, tc.wantMood)
		}
	}
}

func TestWindCardinal(t *testing.T) {
	cases := map[int]string{
		0:    "N",
		45:   "NE",
		90:   "E",
		135:  "SE",
		180:  "S",
		225:  "SO",
		270:  "O",
		315:  "NO",
		359:  "N",
		-90:  "O",
		405:  "NE",
	}
	for deg, want := range cases {
		if got := windCardinal(deg); got != want {
			t.Errorf("windCardinal(%d) = %q, want %q", deg, got, want)
		}
	}
}

func TestExtractTimeHHMM(t *testing.T) {
	if got := extractTimeHHMM("2026-12-26T08:42"); got != "08:42" {
		t.Errorf("extractTimeHHMM = %q, want 08:42", got)
	}
	if got := extractTimeHHMM("invalid"); got != "" {
		t.Errorf("extractTimeHHMM(invalid) = %q, want empty", got)
	}
}
