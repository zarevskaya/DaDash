package ical

import (
	"bufio"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

const maxICSBytes = 2 * 1024 * 1024 // 2 Mo

// Provider lit et affiche les prochains événements d'un flux calendrier iCal (.ics).
type Provider struct {
	client *http.Client
}

func New() *Provider {
	return &Provider{
		client: &http.Client{
			Timeout: 8 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: envInsecureTLS()}, //nolint:gosec
			},
		},
	}
}

func envInsecureTLS() bool {
	raw := strings.TrimSpace(os.Getenv("HEALTHCHECK_INSECURE_TLS"))
	return raw == "" || strings.EqualFold(raw, "true") || raw == "1"
}

func (p *Provider) Type() string { return "ical" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "ical",
		Name:               "Calendrier (iCal / .ics)",
		Description:        "Affiche les événements à venir depuis un flux iCal (Radarr, Sonarr, Google Calendar, Nextcloud...).",
		Icon:               "calendar",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 600,
		Fields: []widgets.ConfigField{
			{Key: "url", Label: "URL du flux .ics", Type: "text", Placeholder: "http://sonarr.local:8989/feed/v3/calendar/Sonarr.ics?apikey=..."},
			{Key: "limit", Label: "Nombre max d'événements", Type: "number", Default: 6},
			{Key: "days_ahead", Label: "Fenêtre (jours à venir)", Type: "number", Default: 30},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"url":        "",
		"limit":      6,
		"days_ahead": 30,
	}
}

type Event struct {
	Title    string `json:"title"`
	Location string `json:"location,omitempty"`
	StartISO string `json:"start_iso"`
	AllDay   bool   `json:"all_day"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	rawURL, _ := req.Config["url"].(string)
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return map[string]any{"events": []Event{}}, nil
	}
	if !strings.HasPrefix(rawURL, "http://") && !strings.HasPrefix(rawURL, "https://") {
		return nil, errors.New("URL HTTP(S) invalide")
	}

	limit := toInt(req.Config["limit"], 6)
	if limit < 1 {
		limit = 6
	}
	if limit > 30 {
		limit = 30
	}
	daysAhead := toInt(req.Config["days_ahead"], 30)
	if daysAhead < 1 {
		daysAhead = 30
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "DashDash-iCal/1.0")
	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("flux iCal inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxICSBytes))
	if err != nil {
		return nil, err
	}

	events := parseICS(string(body), time.Now().Add(-12*time.Hour), time.Now().Add(time.Duration(daysAhead)*24*time.Hour))
	if len(events) > limit {
		events = events[:limit]
	}

	return map[string]any{
		"events": events,
	}, nil
}

func parseICS(raw string, from, to time.Time) []Event {
	// Déplie les lignes continuées (RFC 5545 line folding)
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	unfolded := strings.ReplaceAll(normalized, "\n ", "")
	unfolded = strings.ReplaceAll(unfolded, "\n\t", "")

	var events []Event
	inEvent := false
	var title, location, dtStartRaw, dtStartParams string

	sc := bufio.NewScanner(strings.NewReader(unfolded))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case line == "BEGIN:VEVENT":
			inEvent = true
			title, location, dtStartRaw, dtStartParams = "", "", "", ""
		case line == "END:VEVENT" && inEvent:
			inEvent = false
			if dtStartRaw == "" || title == "" {
				continue
			}
			t, allDay, ok := parseICSTime(dtStartRaw, dtStartParams)
			if !ok {
				continue
			}
			if t.Before(from) || t.After(to) {
				continue
			}
			events = append(events, Event{
				Title:    unescapeICS(title),
				Location: unescapeICS(location),
				StartISO: t.UTC().Format(time.RFC3339),
				AllDay:   allDay,
			})
		case inEvent:
			colon := strings.IndexByte(line, ':')
			if colon <= 0 {
				continue
			}
			keyPart := line[:colon]
			val := line[colon+1:]
			key := keyPart
			params := ""
			if semi := strings.IndexByte(keyPart, ';'); semi > 0 {
				key = keyPart[:semi]
				params = keyPart[semi+1:]
			}
			switch strings.ToUpper(key) {
			case "SUMMARY":
				title = val
			case "LOCATION":
				location = val
			case "DTSTART":
				dtStartRaw = val
				dtStartParams = params
			}
		}
	}

	sort.Slice(events, func(i, j int) bool {
		return events[i].StartISO < events[j].StartISO
	})
	return events
}

func parseICSTime(val, params string) (time.Time, bool, bool) {
	val = strings.TrimSpace(val)
	upperParams := strings.ToUpper(params)
	if strings.Contains(upperParams, "VALUE=DATE") || len(val) == 8 {
		t, err := time.Parse("20060102", val)
		return t, true, err == nil
	}
	if strings.HasSuffix(val, "Z") {
		t, err := time.Parse("20060102T150405Z", val)
		return t, false, err == nil
	}
	if strings.Contains(upperParams, "TZID=") {
		for _, part := range strings.Split(params, ";") {
			if strings.HasPrefix(strings.ToUpper(part), "TZID=") {
				tz := strings.TrimPrefix(part, part[:5])
				if loc, err := time.LoadLocation(tz); err == nil {
					if t, err2 := time.ParseInLocation("20060102T150405", val, loc); err2 == nil {
						return t, false, true
					}
				}
			}
		}
	}
	if t, err := time.ParseInLocation("20060102T150405", val, time.Local); err == nil {
		return t, false, true
	}
	return time.Time{}, false, false
}

func unescapeICS(s string) string {
	s = strings.ReplaceAll(s, `\,`, ",")
	s = strings.ReplaceAll(s, `\;`, ";")
	s = strings.ReplaceAll(s, `\n`, " ")
	s = strings.ReplaceAll(s, `\\`, `\`)
	return strings.TrimSpace(s)
}

func toInt(v any, def int) int {
	switch n := v.(type) {
	case int:
		return n
	case float64:
		return int(n)
	default:
		return def
	}
}
