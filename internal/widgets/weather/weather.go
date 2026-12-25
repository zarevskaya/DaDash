package weather

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

type Provider struct {
	client *http.Client
}

func New() *Provider {
	return &Provider{
		client: &http.Client{Timeout: 5 * time.Second},
	}
}

func (p *Provider) Type() string { return "weather" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "weather",
		Name:               "Météo locale",
		Description:        "Météo en temps réel et prévisions 3 jours via Open-Meteo (sans clé API).",
		Icon:               "cloud-sun",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 900, // 15 min
		Fields: []widgets.ConfigField{
			{Key: "city", Label: "Ville", Type: "text", Placeholder: "Paris", Default: "Paris"},
			{Key: "latitude", Label: "Latitude (optionnel)", Type: "number", Placeholder: "48.8566"},
			{Key: "longitude", Label: "Longitude (optionnel)", Type: "number", Placeholder: "2.3522"},
			{Key: "unit", Label: "Unité", Type: "select", Options: []string{"celsius", "fahrenheit"}, Default: "celsius"},
			{Key: "show_temp", Label: "Afficher la température", Type: "boolean", Default: true},
			{Key: "show_icon", Label: "Afficher l'icône météo", Type: "boolean", Default: true},
			{Key: "show_city", Label: "Afficher la ville", Type: "boolean", Default: true},
			{Key: "show_condition", Label: "Afficher l'état météo", Type: "boolean", Default: true},
			{Key: "show_details", Label: "Afficher ressenti, humidité et vent", Type: "boolean", Default: true},
			{Key: "show_forecast", Label: "Afficher les prévisions 3 jours", Type: "boolean", Default: true},
		},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"city":           "Paris",
		"latitude":       nil,
		"longitude":      nil,
		"unit":           "celsius",
		"show_temp":      true,
		"show_icon":      true,
		"show_city":      true,
		"show_condition": true,
		"show_details":   true,
		"show_forecast":  true,
	}
}

type openMeteoResp struct {
	Current struct {
		Temperature2m       float64 `json:"temperature_2m"`
		RelativeHumidity2m  int     `json:"relative_humidity_2m"`
		ApparentTemperature float64 `json:"apparent_temperature"`
		WeatherCode         int     `json:"weather_code"`
		WindSpeed10m        float64 `json:"wind_speed_10m"`
		IsDay               int     `json:"is_day"`
	} `json:"current"`
	Daily struct {
		Time             []string  `json:"time"`
		WeatherCode      []int     `json:"weather_code"`
		Temperature2mMax []float64 `json:"temperature_2m_max"`
		Temperature2mMin []float64 `json:"temperature_2m_min"`
	} `json:"daily"`
}

type geoResp struct {
	Results []struct {
		Name      string  `json:"name"`
		Country   string  `json:"country"`
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"results"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	city, _ := req.Config["city"].(string)
	city = strings.TrimSpace(city)
	unit, _ := req.Config["unit"].(string)
	if unit != "fahrenheit" {
		unit = "celsius"
	}

	lat, hasLat := toFloat(req.Config["latitude"])
	lon, hasLon := toFloat(req.Config["longitude"])

	// Si l'utilisateur a changé la ville mais conservé les anciennes coordonnées par défaut de Paris,
	// privilégier le géocodage de la ville demandée.
	isLegacyParisCoords := hasLat && hasLon && lat > 48.85 && lat < 48.86 && lon > 2.35 && lon < 2.36
	needGeocode := city != "" && (!hasLat || !hasLon || (lat == 0 && lon == 0) || (isLegacyParisCoords && !strings.EqualFold(city, "Paris")))

	if needGeocode {
		resolvedLat, resolvedLon, resolvedName, err := p.geocode(ctx, city)
		if err != nil {
			return nil, fmt.Errorf("géocodage impossible pour %q: %w", city, err)
		}
		lat, lon = resolvedLat, resolvedLon
		if resolvedName != "" {
			city = resolvedName
		}
	}
	if city == "" {
		city = fmt.Sprintf("%.2f, %.2f", lat, lon)
	}

	endpoint := fmt.Sprintf(
		"https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto&temperature_unit=%s",
		lat, lon, unit,
	)

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("open-meteo inaccessible: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("open-meteo erreur HTTP %d", resp.StatusCode)
	}

	var data openMeteoResp
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}

	label, icon := describeWMO(data.Current.WeatherCode, data.Current.IsDay == 1)
	unitSymbol := "°C"
	if unit == "fahrenheit" {
		unitSymbol = "°F"
	}

	type dayForecast struct {
		Date string  `json:"date"`
		Min  float64 `json:"min"`
		Max  float64 `json:"max"`
		Icon string  `json:"icon"`
	}
	var forecast []dayForecast
	for i := 1; i < len(data.Daily.Time) && i < 4; i++ {
		_, fIcon := describeWMO(data.Daily.WeatherCode[i], true)
		forecast = append(forecast, dayForecast{
			Date: data.Daily.Time[i],
			Min:  data.Daily.Temperature2mMin[i],
			Max:  data.Daily.Temperature2mMax[i],
			Icon: fIcon,
		})
	}

	todayMin, todayMax := 0.0, 0.0
	if len(data.Daily.Temperature2mMin) > 0 {
		todayMin = data.Daily.Temperature2mMin[0]
		todayMax = data.Daily.Temperature2mMax[0]
	}

	return map[string]any{
		"city":        city,
		"temperature": data.Current.Temperature2m,
		"apparent":    data.Current.ApparentTemperature,
		"humidity":    data.Current.RelativeHumidity2m,
		"wind_kmh":    data.Current.WindSpeed10m,
		"condition":   label,
		"icon":        icon,
		"unit_symbol": unitSymbol,
		"today_min":   todayMin,
		"today_max":   todayMax,
		"forecast":    forecast,
	}, nil
}

func (p *Provider) geocode(ctx context.Context, city string) (float64, float64, string, error) {
	u := "https://geocoding-api.open-meteo.com/v1/search?name=" + url.QueryEscape(city) + "&count=1&language=fr&format=json"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return 0, 0, "", err
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return 0, 0, "", err
	}
	defer resp.Body.Close()

	var gr geoResp
	if err := json.NewDecoder(resp.Body).Decode(&gr); err != nil {
		return 0, 0, "", err
	}
	if len(gr.Results) == 0 {
		return 0, 0, "", fmt.Errorf("ville introuvable")
	}
	r := gr.Results[0]
	return r.Latitude, r.Longitude, r.Name, nil
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case string:
		if strings.TrimSpace(n) == "" {
			return 0, false
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func describeWMO(code int, isDay bool) (string, string) {
	switch code {
	case 0:
		if isDay {
			return "Ciel dégagé", "sun"
		}
		return "Nuit claire", "moon"
	case 1, 2:
		if isDay {
			return "Partiellement nuageux", "cloud-sun"
		}
		return "Partiellement nuageux", "cloud-moon"
	case 3:
		return "Couvert", "cloud"
	case 45, 48:
		return "Brouillard", "cloud-fog"
	case 51, 53, 55, 56, 57:
		return "Bruine", "cloud-drizzle"
	case 61, 63, 65, 66, 67, 80, 81, 82:
		return "Pluie", "cloud-rain"
	case 71, 73, 75, 77, 85, 86:
		return "Neige", "cloud-snow"
	case 95, 96, 99:
		return "Orage", "cloud-lightning"
	default:
		return "Variable", "cloud"
	}
}
