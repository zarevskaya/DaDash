package rss

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

const maxFeedBytes = 2 * 1024 * 1024

// Provider lit des flux RSS 2.0 et Atom sans dépendance externe.
type Provider struct {
	client *http.Client
}

func New() *Provider {
	return &Provider{
		client: &http.Client{Timeout: 6 * time.Second},
	}
}

func (p *Provider) Type() string { return "rss" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "rss",
		Name:               "Flux RSS / Atom",
		Description:        "Affiche les derniers articles d'un flux RSS ou Atom (veille tech, releases GitHub, blogs).",
		Icon:               "rss",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 900,
		Fields: []widgets.ConfigField{
			{Key: "feed_url", Label: "URL du flux RSS / Atom", Type: "text", Placeholder: "https://github.com/jellyfin/jellyfin/releases.atom"},
			{Key: "limit", Label: "Nombre d'articles", Type: "select", Options: []string{"3", "5", "8", "12"}, Default: "5"},
			{Key: "show_date", Label: "Afficher la date de publication", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"feed_url":  "https://github.com/jellyfin/jellyfin/releases.atom",
		"limit":     "5",
		"show_date": true,
	}
}

type rssDoc struct {
	Channel struct {
		Title string `xml:"title"`
		Items []struct {
			Title   string `xml:"title"`
			Link    string `xml:"link"`
			PubDate string `xml:"pubDate"`
		} `xml:"item"`
	} `xml:"channel"`
}

type atomDoc struct {
	Title   string `xml:"title"`
	Entries []struct {
		Title   string `xml:"title"`
		Updated string `xml:"updated"`
		Links   []struct {
			Href string `xml:"href,attr"`
			Rel  string `xml:"rel,attr"`
		} `xml:"link"`
	} `xml:"entry"`
}

type feedItem struct {
	Title string `json:"title"`
	Link  string `json:"link"`
	Date  string `json:"date"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	feedURL, _ := req.Config["feed_url"].(string)
	feedURL = strings.TrimSpace(feedURL)
	if feedURL == "" {
		return nil, errors.New("configurez l'URL d'un flux RSS ou Atom")
	}
	u, err := url.Parse(feedURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errors.New("URL de flux invalide")
	}

	limit := 5
	if rawLim, ok := req.Config["limit"].(string); ok {
		if n, err := strconv.Atoi(rawLim); err == nil && n >= 1 && n <= 20 {
			limit = n
		}
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, feedURL, nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "DashDash-RSS/1.0")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("flux inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFeedBytes))
	if err != nil {
		return nil, err
	}

	sourceTitle, items, err := parseFeed(body, limit)
	if err != nil {
		return nil, err
	}

	return map[string]any{
		"source": sourceTitle,
		"items":  items,
	}, nil
}

func parseFeed(data []byte, limit int) (string, []feedItem, error) {
	var r rssDoc
	if err := xml.Unmarshal(data, &r); err == nil && len(r.Channel.Items) > 0 {
		items := make([]feedItem, 0, min(limit, len(r.Channel.Items)))
		for i, it := range r.Channel.Items {
			if i >= limit {
				break
			}
			items = append(items, feedItem{
				Title: strings.TrimSpace(it.Title),
				Link:  strings.TrimSpace(it.Link),
				Date:  formatFeedDate(it.PubDate),
			})
		}
		return strings.TrimSpace(r.Channel.Title), items, nil
	}

	var a atomDoc
	if err := xml.Unmarshal(data, &a); err == nil && len(a.Entries) > 0 {
		items := make([]feedItem, 0, min(limit, len(a.Entries)))
		for i, en := range a.Entries {
			if i >= limit {
				break
			}
			link := ""
			for _, l := range en.Links {
				if l.Rel == "" || l.Rel == "alternate" {
					link = l.Href
					break
				}
			}
			if link == "" && len(en.Links) > 0 {
				link = en.Links[0].Href
			}
			items = append(items, feedItem{
				Title: strings.TrimSpace(en.Title),
				Link:  strings.TrimSpace(link),
				Date:  formatFeedDate(en.Updated),
			})
		}
		return strings.TrimSpace(a.Title), items, nil
	}

	return "", nil, errors.New("format RSS/Atom non reconnu")
}

func formatFeedDate(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	layouts := []string{
		time.RFC1123Z,
		time.RFC1123,
		time.RFC3339,
		time.RFC822Z,
		time.RFC822,
		"2006-01-02T15:04:05Z",
	}
	for _, l := range layouts {
		if t, err := time.Parse(l, raw); err == nil {
			return t.Format("02/01")
		}
	}
	if len(raw) >= 10 {
		return raw[:10]
	}
	return raw
}
