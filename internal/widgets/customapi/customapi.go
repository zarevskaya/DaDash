package customapi

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strconv"
	"strings"
	"time"

	"dashdash/internal/widgets"
)

const maxResponseBytes = 2 * 1024 * 1024 // 2 Mo max par réponse API

// EndpointSpec décrit un appel HTTP (GET par défaut ou POST JSON) relatif à l'URL de base de l'intégration.
type EndpointSpec struct {
	Key     string            `json:"key"`
	Path    string            `json:"path"`
	Method  string            `json:"method,omitempty"`  // GET (défaut) ou POST
	Body    string            `json:"body,omitempty"`    // Corps JSON optionnel pour POST (ex: JSON-RPC)
	Headers map[string]string `json:"headers,omitempty"` // Headers additionnels (ex: OCS-APIRequest: true)
}

// MetricSpec décrit une métrique à extraire d'une réponse JSON.
type MetricSpec struct {
	Label    string `json:"label"`
	Endpoint string `json:"endpoint,omitempty"` // clé d'endpoint (optionnel si un seul endpoint)
	Path     string `json:"path"`               // dot-path ex: "MovieCount", "data.0.cpu", "$len"
	Format   string `json:"format,omitempty"`   // "number", "bytes", "percent", "decimal", "text", "progress"
	Suffix   string `json:"suffix,omitempty"`
}

// Preset représente un modèle prêt à l'emploi en 1 clic pour l'UI.
type Preset struct {
	ID             string         `json:"id"`
	Name           string         `json:"name"`
	Icon           string         `json:"icon"`
	Description    string         `json:"description"`
	DefaultURL     string         `json:"default_url"`
	AuthType       string         `json:"auth_type"`   // none, header, bearer, basic, query
	AuthHeader     string         `json:"auth_header"` // nom header ou query param
	AuthPrefix     string         `json:"auth_prefix"` // ex: "PVEAPIToken="
	AuthHint       string         `json:"auth_hint"`
	SkipTLSVerify  bool           `json:"skip_tls_verify"`
	CacheTTLSec    int            `json:"cache_ttl_sec"`
	Endpoints      []EndpointSpec `json:"endpoints"`
	Metrics        []MetricSpec   `json:"metrics"`
}

// Presets retourne le catalogue embarqué des modèles prêts à l'emploi.
func Presets() []Preset {
	return []Preset{
		{
			ID:          "jellyfin",
			Name:        "Jellyfin",
			Icon:        "jellyfin",
			Description: "Films, séries, épisodes et sessions actives",
			DefaultURL:  "http://jellyfin.local:8096",
			AuthType:    "header",
			AuthHeader:  "Authorization",
			AuthPrefix:  "MediaBrowser Token=",
			AuthHint:    "Clé API Jellyfin (Tableau de bord → Avancé → Clés API)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "counts", Path: "/Items/Counts"},
				{Key: "sessions", Path: "/Sessions"},
			},
			Metrics: []MetricSpec{
				{Label: "Films", Endpoint: "counts", Path: "MovieCount", Format: "number"},
				{Label: "Séries", Endpoint: "counts", Path: "SeriesCount", Format: "number"},
				{Label: "Épisodes", Endpoint: "counts", Path: "EpisodeCount", Format: "number"},
				{Label: "Sessions", Endpoint: "sessions", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "immich",
			Name:        "Immich",
			Icon:        "immich",
			Description: "Photos, vidéos et espace utilisé",
			DefaultURL:  "http://immich.local:2283",
			AuthType:    "header",
			AuthHeader:  "x-api-key",
			AuthHint:    "Clé API Immich (Paramètres du compte → Clés API)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/api/server/statistics"},
			},
			Metrics: []MetricSpec{
				{Label: "Photos", Endpoint: "stats", Path: "photos", Format: "number"},
				{Label: "Vidéos", Endpoint: "stats", Path: "videos", Format: "number"},
				{Label: "Stockage", Endpoint: "stats", Path: "usage", Format: "bytes"},
			},
		},
		{
			ID:          "komga",
			Name:        "Komga",
			Icon:        "komga",
			Description: "Séries, livres et bibliothèques",
			DefaultURL:  "http://komga.local:25600",
			AuthType:    "header",
			AuthHeader:  "X-API-Key",
			AuthHint:    "Clé API Komga (ou Basic Auth user:pass)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "series", Path: "/api/v1/series?size=1"},
				{Key: "books", Path: "/api/v1/books?size=1"},
				{Key: "libs", Path: "/api/v1/libraries"},
			},
			Metrics: []MetricSpec{
				{Label: "Séries", Endpoint: "series", Path: "totalElements", Format: "number"},
				{Label: "Livres", Endpoint: "books", Path: "totalElements", Format: "number"},
				{Label: "Bibliothèques", Endpoint: "libs", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "adguard-home",
			Name:        "AdGuard Home",
			Icon:        "adguard-home",
			Description: "Requêtes DNS et publicités bloquées",
			DefaultURL:  "http://adguard.local",
			AuthType:    "basic",
			AuthHint:    "Identifiants au format utilisateur:motdepasse",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/control/stats"},
			},
			Metrics: []MetricSpec{
				{Label: "Requêtes DNS", Endpoint: "stats", Path: "num_dns_queries", Format: "number"},
				{Label: "Bloquées", Endpoint: "stats", Path: "num_blocked_filtering", Format: "number"},
				{Label: "Latence", Endpoint: "stats", Path: "avg_processing_time", Format: "decimal", Suffix: " s"},
			},
		},
		{
			ID:          "radarr",
			Name:        "Radarr",
			Icon:        "radarr",
			Description: "Catalogue de films et file de téléchargement",
			DefaultURL:  "http://radarr.local:7878",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Radarr (Settings → General)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "movies", Path: "/api/v3/movie"},
				{Key: "queue", Path: "/api/v3/queue/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Films", Endpoint: "movies", Path: "$len", Format: "number"},
				{Label: "File active", Endpoint: "queue", Path: "totalCount", Format: "number"},
			},
		},
		{
			ID:          "sonarr",
			Name:        "Sonarr",
			Icon:        "sonarr",
			Description: "Catalogue de séries et file de téléchargement",
			DefaultURL:  "http://sonarr.local:8989",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Sonarr (Settings → General)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "series", Path: "/api/v3/series"},
				{Key: "queue", Path: "/api/v3/queue/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Séries", Endpoint: "series", Path: "$len", Format: "number"},
				{Label: "File active", Endpoint: "queue", Path: "totalCount", Format: "number"},
			},
		},
		{
			ID:            "proxmox",
			Name:          "Proxmox VE",
			Icon:          "proxmox",
			Description:   "Nœuds, CPU et RAM via API Token",
			DefaultURL:    "https://proxmox.local:8006",
			AuthType:      "header",
			AuthHeader:    "Authorization",
			AuthPrefix:    "PVEAPIToken=",
			AuthHint:      "Token au format user@pam!tokenid=uuid",
			SkipTLSVerify: true,
			CacheTTLSec:   60,
			Endpoints: []EndpointSpec{
				{Key: "nodes", Path: "/api2/json/nodes"},
			},
			Metrics: []MetricSpec{
				{Label: "Nœuds", Endpoint: "nodes", Path: "data.$len", Format: "number"},
				{Label: "Statut #1", Endpoint: "nodes", Path: "data.0.status", Format: "text"},
				{Label: "CPU #1", Endpoint: "nodes", Path: "data.0.cpu", Format: "percent"},
			},
		},
		{
			ID:          "portainer",
			Name:        "Portainer",
			Icon:        "portainer",
			Description: "Environnements Docker gérés",
			DefaultURL:  "https://portainer.local:9443",
			AuthType:    "header",
			AuthHeader:  "X-API-Key",
			AuthHint:    "Access Token Portainer (Mon compte → Access tokens)",
			SkipTLSVerify: true,
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "env", Path: "/api/endpoints"},
			},
			Metrics: []MetricSpec{
				{Label: "Environnements", Endpoint: "env", Path: "$len", Format: "number"},
				{Label: "Conteneurs actifs", Endpoint: "env", Path: "0.Snapshots.0.RunningContainerCount", Format: "number"},
				{Label: "Arrêtés", Endpoint: "env", Path: "0.Snapshots.0.StoppedContainerCount", Format: "number"},
			},
		},
		{
			ID:          "plex",
			Name:        "Plex",
			Icon:        "plex",
			Description: "Bibliothèques et sessions actives Plex",
			DefaultURL:  "http://plex.local:32400",
			AuthType:    "header",
			AuthHeader:  "X-Plex-Token",
			AuthHint:    "X-Plex-Token de votre serveur Plex",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "sections", Path: "/library/sections"},
				{Key: "sessions", Path: "/status/sessions"},
			},
			Metrics: []MetricSpec{
				{Label: "Bibliothèques", Endpoint: "sections", Path: "MediaContainer.size", Format: "number"},
				{Label: "Lectures en cours", Endpoint: "sessions", Path: "MediaContainer.size", Format: "number"},
			},
		},
		{
			ID:          "emby",
			Name:        "Emby",
			Icon:        "emby",
			Description: "Films, séries et épisodes Emby",
			DefaultURL:  "http://emby.local:8096",
			AuthType:    "header",
			AuthHeader:  "X-Emby-Token",
			AuthHint:    "Clé API Emby (Paramètres → Clés API)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "counts", Path: "/emby/Items/Counts"},
			},
			Metrics: []MetricSpec{
				{Label: "Films", Endpoint: "counts", Path: "MovieCount", Format: "number"},
				{Label: "Séries", Endpoint: "counts", Path: "SeriesCount", Format: "number"},
				{Label: "Épisodes", Endpoint: "counts", Path: "EpisodeCount", Format: "number"},
			},
		},
		{
			ID:          "overseerr",
			Name:        "Overseerr",
			Icon:        "overseerr",
			Description: "Demandes de médias en attente et approuvées",
			DefaultURL:  "http://overseerr.local:5055",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Overseerr (Settings → General)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "req", Path: "/api/v1/request/count"},
			},
			Metrics: []MetricSpec{
				{Label: "En attente", Endpoint: "req", Path: "pending", Format: "number"},
				{Label: "Approuvées", Endpoint: "req", Path: "approved", Format: "number"},
				{Label: "Disponibles", Endpoint: "req", Path: "available", Format: "number"},
			},
		},
		{
			ID:          "jellyseerr",
			Name:        "Jellyseerr",
			Icon:        "jellyseerr",
			Description: "Demandes de médias pour Jellyfin",
			DefaultURL:  "http://jellyseerr.local:5055",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Jellyseerr (Settings → General)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "req", Path: "/api/v1/request/count"},
			},
			Metrics: []MetricSpec{
				{Label: "En attente", Endpoint: "req", Path: "pending", Format: "number"},
				{Label: "Approuvées", Endpoint: "req", Path: "approved", Format: "number"},
				{Label: "Disponibles", Endpoint: "req", Path: "available", Format: "number"},
			},
		},
		{
			ID:          "tautulli",
			Name:        "Tautulli",
			Icon:        "tautulli",
			Description: "Activité et bande passante Plex",
			DefaultURL:  "http://tautulli.local:8181",
			AuthType:    "query",
			AuthHeader:  "apikey",
			AuthHint:    "Clé API Tautulli (Settings → Web Interface)",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{Key: "act", Path: "/api/v2?cmd=get_activity"},
			},
			Metrics: []MetricSpec{
				{Label: "Streams actifs", Endpoint: "act", Path: "response.data.stream_count", Format: "number"},
				{Label: "Direct Play", Endpoint: "act", Path: "response.data.stream_count_direct_play", Format: "number"},
				{Label: "Transcode", Endpoint: "act", Path: "response.data.stream_count_transcode", Format: "number"},
			},
		},
		{
			ID:          "audiobookshelf",
			Name:        "Audiobookshelf",
			Icon:        "audiobookshelf",
			Description: "Bibliothèques de livres audio et podcasts",
			DefaultURL:  "http://audiobookshelf.local:13378",
			AuthType:    "bearer",
			AuthHint:    "API Token Audiobookshelf (Profil utilisateur → API Token)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "libs", Path: "/api/libraries"},
			},
			Metrics: []MetricSpec{
				{Label: "Bibliothèques", Endpoint: "libs", Path: "libraries.$len", Format: "number"},
			},
		},
		{
			ID:          "kavita",
			Name:        "Kavita",
			Icon:        "kavita",
			Description: "Statistiques serveur de lecture Kavita",
			DefaultURL:  "http://kavita.local:5000",
			AuthType:    "bearer",
			AuthHint:    "JWT / API Token Kavita",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/api/Stats/server/stats"},
			},
			Metrics: []MetricSpec{
				{Label: "Séries", Endpoint: "stats", Path: "seriesCount", Format: "number"},
				{Label: "Volumes", Endpoint: "stats", Path: "volumeCount", Format: "number"},
				{Label: "Chapitres", Endpoint: "stats", Path: "chapterCount", Format: "number"},
			},
		},
		{
			ID:          "lidarr",
			Name:        "Lidarr",
			Icon:        "lidarr",
			Description: "Artistes et file de téléchargement audio",
			DefaultURL:  "http://lidarr.local:8686",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Lidarr (Settings → General)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "artists", Path: "/api/v1/artist"},
				{Key: "queue", Path: "/api/v1/queue/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Artistes", Endpoint: "artists", Path: "$len", Format: "number"},
				{Label: "File active", Endpoint: "queue", Path: "totalCount", Format: "number"},
			},
		},
		{
			ID:          "prowlarr",
			Name:        "Prowlarr",
			Icon:        "prowlarr",
			Description: "Indexeurs configurés dans Prowlarr",
			DefaultURL:  "http://prowlarr.local:9696",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Prowlarr (Settings → General)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "idx", Path: "/api/v1/indexer"},
			},
			Metrics: []MetricSpec{
				{Label: "Indexeurs", Endpoint: "idx", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "bazarr",
			Name:        "Bazarr",
			Icon:        "bazarr",
			Description: "Sous-titres manquants films et séries",
			DefaultURL:  "http://bazarr.local:6767",
			AuthType:    "header",
			AuthHeader:  "X-API-KEY",
			AuthHint:    "Clé API Bazarr (Settings → General)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "badges", Path: "/api/badges"},
			},
			Metrics: []MetricSpec{
				{Label: "Épisodes manquants", Endpoint: "badges", Path: "episodes", Format: "number"},
				{Label: "Films manquants", Endpoint: "badges", Path: "movies", Format: "number"},
			},
		},
		{
			ID:          "sabnzbd",
			Name:        "SABnzbd",
			Icon:        "sabnzbd",
			Description: "Vitesse et file de téléchargement Usenet",
			DefaultURL:  "http://sabnzbd.local:8080",
			AuthType:    "query",
			AuthHeader:  "apikey",
			AuthHint:    "Clé API SABnzbd (Config → General)",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{Key: "q", Path: "/api?mode=queue&output=json"},
			},
			Metrics: []MetricSpec{
				{Label: "Vitesse", Endpoint: "q", Path: "queue.speed", Format: "text"},
				{Label: "En file", Endpoint: "q", Path: "queue.noofslots", Format: "number"},
				{Label: "Restant", Endpoint: "q", Path: "queue.sizeleft", Format: "text"},
			},
		},
		{
			ID:          "pi-hole",
			Name:        "Pi-hole",
			Icon:        "pi-hole",
			Description: "Requêtes DNS et publicités bloquées",
			DefaultURL:  "http://pihole.local",
			AuthType:    "query",
			AuthHeader:  "auth",
			AuthHint:    "Clé API Pi-hole (Settings → API)",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/admin/api.php?summaryRaw"},
			},
			Metrics: []MetricSpec{
				{Label: "Requêtes", Endpoint: "stats", Path: "dns_queries_today", Format: "number"},
				{Label: "Bloquées", Endpoint: "stats", Path: "ads_blocked_today", Format: "number"},
				{Label: "% Bloqué", Endpoint: "stats", Path: "ads_percentage_today", Format: "percent"},
			},
		},
		{
			ID:          "home-assistant",
			Name:        "Home Assistant",
			Icon:        "home-assistant",
			Description: "État et nombre d'entités domotiques",
			DefaultURL:  "http://homeassistant.local:8123",
			AuthType:    "bearer",
			AuthHint:    "Jeton d'accès longue durée (Profil → Sécurité)",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "states", Path: "/api/states"},
				{Key: "cfg", Path: "/api/config"},
			},
			Metrics: []MetricSpec{
				{Label: "Entités", Endpoint: "states", Path: "$len", Format: "number"},
				{Label: "Version", Endpoint: "cfg", Path: "version", Format: "text"},
			},
		},
		{
			ID:          "paperless-ngx",
			Name:        "Paperless-ngx",
			Icon:        "paperless-ngx",
			Description: "Documents indexés et boîte de réception",
			DefaultURL:  "http://paperless.local:8000",
			AuthType:    "header",
			AuthHeader:  "Authorization",
			AuthPrefix:  "Token ",
			AuthHint:    "Token API Paperless-ngx (Mon profil → API Auth Token)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/api/statistics/"},
			},
			Metrics: []MetricSpec{
				{Label: "Documents", Endpoint: "stats", Path: "documents_total", Format: "number"},
				{Label: "Boîte de réception", Endpoint: "stats", Path: "documents_inbox", Format: "number"},
			},
		},
		{
			ID:          "gitea",
			Name:        "Gitea / Forgejo",
			Icon:        "gitea",
			Description: "Version serveur et dépôts accessibles",
			DefaultURL:  "http://gitea.local:3000",
			AuthType:    "header",
			AuthHeader:  "Authorization",
			AuthPrefix:  "token ",
			AuthHint:    "Access Token (Paramètres → Applications)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "ver", Path: "/api/v1/version"},
				{Key: "repos", Path: "/api/v1/user/repos?limit=50"},
			},
			Metrics: []MetricSpec{
				{Label: "Dépôts", Endpoint: "repos", Path: "$len", Format: "number"},
				{Label: "Version", Endpoint: "ver", Path: "version", Format: "text"},
			},
		},
		{
			ID:          "readarr",
			Name:        "Readarr",
			Icon:        "readarr",
			Description: "Bibliothèque de livres et file de téléchargement",
			DefaultURL:  "http://readarr.local:8787",
			AuthType:    "header",
			AuthHeader:  "X-Api-Key",
			AuthHint:    "Clé API Readarr (Settings → General)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "books", Path: "/api/v1/book"},
				{Key: "queue", Path: "/api/v1/queue/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Livres", Endpoint: "books", Path: "$len", Format: "number"},
				{Label: "File active", Endpoint: "queue", Path: "totalCount", Format: "number"},
			},
		},
		{
			ID:          "autobrr",
			Name:        "autobrr",
			Icon:        "autobrr",
			Description: "Statistiques des filtres et releases traitées",
			DefaultURL:  "http://autobrr.local:7474",
			AuthType:    "header",
			AuthHeader:  "X-API-Token",
			AuthHint:    "API Key autobrr (Settings → API)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/api/release/stats"},
			},
			Metrics: []MetricSpec{
				{Label: "Total", Endpoint: "stats", Path: "total_count", Format: "number"},
				{Label: "Approuvées", Endpoint: "stats", Path: "push_approved_count", Format: "number"},
				{Label: "Rejetées", Endpoint: "stats", Path: "push_rejected_count", Format: "number"},
			},
		},
		{
			ID:          "nzbget",
			Name:        "NZBGet",
			Icon:        "nzbget",
			Description: "Débit, file et espace libre Usenet",
			DefaultURL:  "http://nzbget.local:6789",
			AuthType:    "basic",
			AuthHint:    "Identifiants au format utilisateur:motdepasse",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{Key: "status", Path: "/jsonrpc/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Débit", Endpoint: "status", Path: "result.DownloadRate", Format: "bytes", Suffix: "/s"},
				{Label: "Restant", Endpoint: "status", Path: "result.RemainingSizeMB", Format: "number", Suffix: " Mo"},
				{Label: "Disque libre", Endpoint: "status", Path: "result.FreeDiskSpaceMB", Format: "number", Suffix: " Mo"},
			},
		},
		{
			ID:          "glances",
			Name:        "Glances",
			Icon:        "glances",
			Description: "CPU, RAM et Swap d'un serveur via API v4",
			DefaultURL:  "http://glances.local:61208",
			AuthType:    "none",
			AuthHint:    "Aucune clé requise par défaut (glances -w)",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{Key: "ql", Path: "/api/4/quicklook"},
			},
			Metrics: []MetricSpec{
				{Label: "CPU", Endpoint: "ql", Path: "cpu", Format: "progress"},
				{Label: "RAM", Endpoint: "ql", Path: "mem", Format: "progress"},
				{Label: "Swap", Endpoint: "ql", Path: "swap", Format: "progress"},
			},
		},
		{
			ID:          "netdata",
			Name:        "Netdata",
			Icon:        "netdata",
			Description: "Version et alertes actives du nœud Netdata",
			DefaultURL:  "http://netdata.local:19999",
			AuthType:    "none",
			AuthHint:    "Aucune clé requise par défaut",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "info", Path: "/api/v1/info"},
			},
			Metrics: []MetricSpec{
				{Label: "Version", Endpoint: "info", Path: "version", Format: "text"},
				{Label: "Avertissements", Endpoint: "info", Path: "alarms.warning", Format: "number"},
				{Label: "Critiques", Endpoint: "info", Path: "alarms.critical", Format: "number"},
			},
		},
		{
			ID:          "traefik",
			Name:        "Traefik",
			Icon:        "traefik",
			Description: "Routeurs, services et erreurs du reverse proxy",
			DefaultURL:  "http://traefik.local:8080",
			AuthType:    "none",
			AuthHint:    "API dashboard Traefik (activez --api.insecure ou protégez via proxy)",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "ov", Path: "/api/overview"},
			},
			Metrics: []MetricSpec{
				{Label: "Routeurs HTTP", Endpoint: "ov", Path: "http.routers.total", Format: "number"},
				{Label: "Services HTTP", Endpoint: "ov", Path: "http.services.total", Format: "number"},
				{Label: "Erreurs", Endpoint: "ov", Path: "http.routers.errors", Format: "number"},
			},
		},
		{
			ID:          "prometheus",
			Name:        "Prometheus",
			Icon:        "prometheus",
			Description: "Cibles de scraping actives et ignorées",
			DefaultURL:  "http://prometheus.local:9090",
			AuthType:    "none",
			AuthHint:    "Aucune clé requise par défaut",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "targets", Path: "/api/v1/targets"},
			},
			Metrics: []MetricSpec{
				{Label: "Cibles actives", Endpoint: "targets", Path: "data.activeTargets.$len", Format: "number"},
				{Label: "Ignorées", Endpoint: "targets", Path: "data.droppedTargets.$len", Format: "number"},
			},
		},
		{
			ID:          "grafana",
			Name:        "Grafana",
			Icon:        "grafana",
			Description: "Tableaux de bord et sources de données Grafana",
			DefaultURL:  "http://grafana.local:3000",
			AuthType:    "bearer",
			AuthHint:    "Service Account Token Grafana (Administration → Service accounts)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "dash", Path: "/api/search?type=dash-db"},
				{Key: "ds", Path: "/api/datasources"},
			},
			Metrics: []MetricSpec{
				{Label: "Dashboards", Endpoint: "dash", Path: "$len", Format: "number"},
				{Label: "Sources", Endpoint: "ds", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "uptime-kuma",
			Name:        "Uptime Kuma",
			Icon:        "uptime-kuma",
			Description: "Groupes publics d'une page de statut Uptime Kuma",
			DefaultURL:  "http://uptime-kuma.local:3001",
			AuthType:    "none",
			AuthHint:    "Adaptez le slug 'default' de votre Status Page si besoin",
			CacheTTLSec: 60,
			Endpoints: []EndpointSpec{
				{Key: "sp", Path: "/api/status-page/default"},
			},
			Metrics: []MetricSpec{
				{Label: "Groupes", Endpoint: "sp", Path: "publicGroupList.$len", Format: "number"},
				{Label: "Incident", Endpoint: "sp", Path: "incident.title", Format: "text"},
			},
		},
		{
			ID:          "speedtest-tracker",
			Name:        "Speedtest Tracker",
			Icon:        "speedtest-tracker",
			Description: "Dernier test de débit (download, upload, ping)",
			DefaultURL:  "http://speedtest.local:8080",
			AuthType:    "bearer",
			AuthHint:    "API Token Speedtest Tracker (Paramètres → API Tokens)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "latest", Path: "/api/v1/results/latest"},
			},
			Metrics: []MetricSpec{
				{Label: "Download", Endpoint: "latest", Path: "data.download", Format: "decimal", Suffix: " Mbps"},
				{Label: "Upload", Endpoint: "latest", Path: "data.upload", Format: "decimal", Suffix: " Mbps"},
				{Label: "Ping", Endpoint: "latest", Path: "data.ping", Format: "decimal", Suffix: " ms"},
			},
		},
		{
			ID:          "tailscale",
			Name:        "Tailscale",
			Icon:        "tailscale",
			Description: "Nombre d'appareils inscrits sur votre tailnet",
			DefaultURL:  "https://api.tailscale.com",
			AuthType:    "bearer",
			AuthHint:    "API Access Token Tailscale (Admin → Settings → Keys)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "dev", Path: "/api/v2/tailnet/-/devices"},
			},
			Metrics: []MetricSpec{
				{Label: "Appareils", Endpoint: "dev", Path: "devices.$len", Format: "number"},
			},
		},
		{
			ID:            "opnsense",
			Name:          "OPNsense",
			Icon:          "opnsense",
			Description:   "État du pare-feu OPNsense via API",
			DefaultURL:    "https://opnsense.local",
			AuthType:      "basic",
			AuthHint:      "Format key:secret généré dans System → Access → Users",
			SkipTLSVerify: true,
			CacheTTLSec:   60,
			Endpoints: []EndpointSpec{
				{Key: "st", Path: "/api/core/system/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Statut", Endpoint: "st", Path: "metadata.system.status", Format: "text"},
			},
		},
		{
			ID:          "syncthing",
			Name:        "Syncthing",
			Icon:        "syncthing",
			Description: "Uptime et connexions actives Syncthing",
			DefaultURL:  "http://syncthing.local:8384",
			AuthType:    "header",
			AuthHeader:  "X-API-Key",
			AuthHint:    "Clé API Syncthing (Actions → Paramètres → Général)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "status", Path: "/rest/system/status"},
				{Key: "conn", Path: "/rest/system/connections"},
			},
			Metrics: []MetricSpec{
				{Label: "Uptime", Endpoint: "status", Path: "uptime", Format: "number", Suffix: " s"},
				{Label: "Pairs", Endpoint: "conn", Path: "connections.$len", Format: "number"},
			},
		},
		{
			ID:            "truenas",
			Name:          "TrueNAS",
			Icon:          "truenas",
			Description:   "Pools ZFS, version et cœurs CPU TrueNAS",
			DefaultURL:    "https://truenas.local",
			AuthType:      "bearer",
			AuthHint:      "API Key TrueNAS (Menu utilisateur → API Keys)",
			SkipTLSVerify: true,
			CacheTTLSec:   120,
			Endpoints: []EndpointSpec{
				{Key: "pools", Path: "/api/v2.0/pool"},
				{Key: "info", Path: "/api/v2.0/system/info"},
			},
			Metrics: []MetricSpec{
				{Label: "Pools", Endpoint: "pools", Path: "$len", Format: "number"},
				{Label: "Version", Endpoint: "info", Path: "version", Format: "text"},
				{Label: "Cœurs CPU", Endpoint: "info", Path: "cores", Format: "number"},
			},
		},
		{
			ID:            "proxmox-backup-server",
			Name:          "Proxmox Backup Server",
			Icon:          "proxmox-backup-server",
			Description:   "Datastores et occupation du stockage PBS",
			DefaultURL:    "https://pbs.local:8007",
			AuthType:      "header",
			AuthHeader:    "Authorization",
			AuthPrefix:    "PBSAPIToken=",
			AuthHint:      "Token au format user@pbs!tokenid:secret",
			SkipTLSVerify: true,
			CacheTTLSec:   180,
			Endpoints: []EndpointSpec{
				{Key: "ds", Path: "/api2/json/status/datastore-usage"},
			},
			Metrics: []MetricSpec{
				{Label: "Datastores", Endpoint: "ds", Path: "data.$len", Format: "number"},
				{Label: "Principal", Endpoint: "ds", Path: "data.0.store", Format: "text"},
				{Label: "Utilisé", Endpoint: "ds", Path: "data.0.used", Format: "bytes"},
			},
		},
		{
			ID:          "authentik",
			Name:        "Authentik",
			Icon:        "authentik",
			Description: "Utilisateurs et applications déclarées dans Authentik",
			DefaultURL:  "https://authentik.local",
			AuthType:    "bearer",
			AuthHint:    "API Token Authentik (Directory → Tokens and App passwords)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "users", Path: "/api/v3/core/users/?page_size=1"},
				{Key: "apps", Path: "/api/v3/core/applications/?page_size=1"},
			},
			Metrics: []MetricSpec{
				{Label: "Utilisateurs", Endpoint: "users", Path: "pagination.count", Format: "number"},
				{Label: "Applications", Endpoint: "apps", Path: "pagination.count", Format: "number"},
			},
		},
		{
			ID:          "gitlab",
			Name:        "GitLab",
			Icon:        "gitlab",
			Description: "Projets accessibles et version de l'instance GitLab",
			DefaultURL:  "https://gitlab.local",
			AuthType:    "header",
			AuthHeader:  "PRIVATE-TOKEN",
			AuthHint:    "Personal Access Token (read_api)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "ver", Path: "/api/v4/version"},
				{Key: "proj", Path: "/api/v4/projects?membership=true&per_page=100"},
			},
			Metrics: []MetricSpec{
				{Label: "Projets", Endpoint: "proj", Path: "$len", Format: "number"},
				{Label: "Version", Endpoint: "ver", Path: "version", Format: "text"},
			},
		},
		{
			ID:          "github",
			Name:        "GitHub",
			Icon:        "github",
			Description: "Dépôts publics et abonnés de votre compte GitHub",
			DefaultURL:  "https://api.github.com",
			AuthType:    "bearer",
			AuthHint:    "Personal Access Token GitHub",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "user", Path: "/user"},
			},
			Metrics: []MetricSpec{
				{Label: "Dépôts publics", Endpoint: "user", Path: "public_repos", Format: "number"},
				{Label: "Abonnés", Endpoint: "user", Path: "followers", Format: "number"},
				{Label: "Abonnements", Endpoint: "user", Path: "following", Format: "number"},
			},
		},
		{
			ID:          "miniflux",
			Name:        "Miniflux",
			Icon:        "miniflux",
			Description: "Articles non lus et flux RSS abonnés",
			DefaultURL:  "http://miniflux.local:8080",
			AuthType:    "header",
			AuthHeader:  "X-Auth-Token",
			AuthHint:    "API Key Miniflux (Settings → API Keys)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "unread", Path: "/v1/entries?status=unread&limit=1"},
				{Key: "feeds", Path: "/v1/feeds"},
			},
			Metrics: []MetricSpec{
				{Label: "Non lus", Endpoint: "unread", Path: "total", Format: "number"},
				{Label: "Flux", Endpoint: "feeds", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "gotify",
			Name:        "Gotify",
			Icon:        "gotify",
			Description: "Applications enregistrées et messages récents",
			DefaultURL:  "http://gotify.local:80",
			AuthType:    "header",
			AuthHeader:  "X-Gotify-Key",
			AuthHint:    "Client Token Gotify (Clients → Create Client)",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "apps", Path: "/application"},
				{Key: "msgs", Path: "/message?limit=100"},
			},
			Metrics: []MetricSpec{
				{Label: "Applications", Endpoint: "apps", Path: "$len", Format: "number"},
				{Label: "Messages", Endpoint: "msgs", Path: "messages.$len", Format: "number"},
			},
		},
		{
			ID:          "linkding",
			Name:        "Linkding",
			Icon:        "linkding",
			Description: "Nombre de favoris sauvegardés dans Linkding",
			DefaultURL:  "http://linkding.local:9090",
			AuthType:    "header",
			AuthHeader:  "Authorization",
			AuthPrefix:  "Token ",
			AuthHint:    "REST API Token (Settings → Integrations)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "bm", Path: "/api/bookmarks/?limit=1"},
			},
			Metrics: []MetricSpec{
				{Label: "Favoris", Endpoint: "bm", Path: "count", Format: "number"},
			},
		},
		{
			ID:          "changedetection",
			Name:        "changedetection.io",
			Icon:        "changedetection",
			Description: "Nombre de pages web surveillées",
			DefaultURL:  "http://changedetection.local:5000",
			AuthType:    "header",
			AuthHeader:  "x-api-key",
			AuthHint:    "API Key (Settings → API)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "watch", Path: "/api/v1/watch"},
			},
			Metrics: []MetricSpec{
				{Label: "Surveillances", Endpoint: "watch", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "n8n",
			Name:        "n8n",
			Icon:        "n8n",
			Description: "Workflows et exécutions récentes n8n",
			DefaultURL:  "http://n8n.local:5678",
			AuthType:    "header",
			AuthHeader:  "X-N8N-API-KEY",
			AuthHint:    "API Key n8n (Settings → n8n API)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "wf", Path: "/api/v1/workflows"},
				{Key: "ex", Path: "/api/v1/executions?limit=50"},
			},
			Metrics: []MetricSpec{
				{Label: "Workflows", Endpoint: "wf", Path: "data.$len", Format: "number"},
				{Label: "Exécutions", Endpoint: "ex", Path: "data.$len", Format: "number"},
			},
		},
		{
			ID:          "mealie",
			Name:        "Mealie",
			Icon:        "mealie",
			Description: "Recettes, utilisateurs et livres de cuisine",
			DefaultURL:  "http://mealie.local:9000",
			AuthType:    "bearer",
			AuthHint:    "API Token Mealie (Profil → Gérer les jetons API)",
			CacheTTLSec: 600,
			Endpoints: []EndpointSpec{
				{Key: "stats", Path: "/api/households/statistics"},
			},
			Metrics: []MetricSpec{
				{Label: "Recettes", Endpoint: "stats", Path: "totalRecipes", Format: "number"},
				{Label: "Utilisateurs", Endpoint: "stats", Path: "totalUsers", Format: "number"},
				{Label: "Livres", Endpoint: "stats", Path: "totalCookbooks", Format: "number"},
			},
		},
		{
			ID:          "vikunja",
			Name:        "Vikunja",
			Icon:        "vikunja",
			Description: "Projets de tâches configurés dans Vikunja",
			DefaultURL:  "http://vikunja.local:3456",
			AuthType:    "bearer",
			AuthHint:    "API Token Vikunja (Paramètres → Jetons API)",
			CacheTTLSec: 180,
			Endpoints: []EndpointSpec{
				{Key: "proj", Path: "/api/v1/projects"},
			},
			Metrics: []MetricSpec{
				{Label: "Projets", Endpoint: "proj", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "cloudflare",
			Name:        "Cloudflare",
			Icon:        "cloudflare",
			Description: "Zones DNS gérées sur votre compte Cloudflare",
			DefaultURL:  "https://api.cloudflare.com",
			AuthType:    "bearer",
			AuthHint:    "API Token Cloudflare (Zone:Read)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "zones", Path: "/client/v4/zones"},
			},
			Metrics: []MetricSpec{
				{Label: "Zones DNS", Endpoint: "zones", Path: "result.$len", Format: "number"},
			},
		},
		{
			ID:          "nextcloud",
			Name:        "Nextcloud",
			Icon:        "nextcloud",
			Description: "Utilisateurs actifs, fichiers et stockage Nextcloud (ServerInfo)",
			DefaultURL:  "https://nextcloud.local",
			AuthType:    "header",
			AuthHeader:  "NC-Token",
			AuthHint:    "Token ServerInfo (Admin → Paramètres système → Serverinfo)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{
					Key:     "info",
					Path:    "/ocs/v2.php/apps/serverinfo/api/v1/info?format=json",
					Headers: map[string]string{"OCS-APIRequest": "true"},
				},
			},
			Metrics: []MetricSpec{
				{Label: "Utilisateurs", Endpoint: "info", Path: "ocs.data.nextcloud.storage.num_users", Format: "number"},
				{Label: "Fichiers", Endpoint: "info", Path: "ocs.data.nextcloud.storage.num_files", Format: "number"},
				{Label: "Version", Endpoint: "info", Path: "ocs.data.nextcloud.system.version", Format: "text"},
			},
		},
		{
			ID:          "transmission",
			Name:        "Transmission (JSON-RPC)",
			Icon:        "transmission",
			Description: "Débit et torrents actifs via JSON-RPC POST",
			DefaultURL:  "http://transmission.local:9091",
			AuthType:    "basic",
			AuthHint:    "Identifiants au format utilisateur:motdepasse (ou vide si sans auth)",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{
					Key:    "stats",
					Path:   "/transmission/rpc",
					Method: "POST",
					Body:   `{"method":"session-stats"}`,
				},
			},
			Metrics: []MetricSpec{
				{Label: "Torrents actifs", Endpoint: "stats", Path: "arguments.activeTorrentCount", Format: "number"},
				{Label: "Download", Endpoint: "stats", Path: "arguments.downloadSpeed", Format: "bytes", Suffix: "/s"},
				{Label: "Upload", Endpoint: "stats", Path: "arguments.uploadSpeed", Format: "bytes", Suffix: "/s"},
			},
		},
		{
			ID:          "qbittorrent",
			Name:        "qBittorrent",
			Icon:        "qbittorrent",
			Description: "Débit download/upload et torrents (login cookie natif)",
			DefaultURL:  "http://qbittorrent.local:8080",
			AuthType:    "basic",
			AuthHint:    "Identifiants au format utilisateur:motdepasse (session cookie gérée automatiquement)",
			CacheTTLSec: 30,
			Endpoints: []EndpointSpec{
				{Key: "transfer", Path: "/api/v2/transfer/info"},
			},
			Metrics: []MetricSpec{
				{Label: "Download", Endpoint: "transfer", Path: "dl_info_speed", Format: "bytes", Suffix: "/s"},
				{Label: "Upload", Endpoint: "transfer", Path: "up_info_speed", Format: "bytes", Suffix: "/s"},
				{Label: "Statut", Endpoint: "transfer", Path: "connection_status", Format: "text"},
			},
		},
		{
			ID:          "nginx-proxy-manager",
			Name:        "Nginx Proxy Manager",
			Icon:        "nginx-proxy-manager",
			Description: "Proxy hosts, redirections et certificats (login JWT natif)",
			DefaultURL:  "http://npm.local:81",
			AuthType:    "basic",
			AuthHint:    "Identifiants au format email:motdepasse (token JWT récupéré automatiquement)",
			CacheTTLSec: 300,
			Endpoints: []EndpointSpec{
				{Key: "hosts", Path: "/api/nginx/proxy-hosts"},
				{Key: "certs", Path: "/api/nginx/certificates"},
			},
			Metrics: []MetricSpec{
				{Label: "Proxy Hosts", Endpoint: "hosts", Path: "$len", Format: "number"},
				{Label: "Certificats SSL", Endpoint: "certs", Path: "$len", Format: "number"},
			},
		},
		{
			ID:          "custom",
			Name:        "API REST Personnalisée",
			Icon:        "server",
			Description: "N'importe quelle application exposant une API JSON",
			DefaultURL:  "http://service.local:8080",
			AuthType:    "header",
			AuthHeader:  "X-API-Key",
			AuthHint:    "Clé API, Bearer token ou user:pass selon le mode d'auth",
			CacheTTLSec: 120,
			Endpoints: []EndpointSpec{
				{Key: "main", Path: "/api/status"},
			},
			Metrics: []MetricSpec{
				{Label: "Statut", Endpoint: "main", Path: "status", Format: "text"},
			},
		},
	}
}

// Provider implémente le widget universel REST/JSON.
type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "customapi" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:                "customapi",
		Name:                "API Universelle (REST/JSON)",
		Description:         "Connectez n'importe quelle application compatible API (Jellyfin, AdGuard, Radarr, Sonarr, API perso...) via presets ou JSON dot-path.",
		Icon:                "plug",
		RequiresIntegration: true,
		IntegrationType:     "any",
		DefaultColSpan:      4,
		DefaultCacheTTLSec:  120,
		Fields:              []widgets.ConfigField{},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"preset":    "jellyfin",
		"icon":      "jellyfin",
		"endpoints": []EndpointSpec{{Key: "counts", Path: "/Items/Counts"}},
		"metrics": []MetricSpec{
			{Label: "Films", Endpoint: "counts", Path: "MovieCount", Format: "number"},
			{Label: "Séries", Endpoint: "counts", Path: "SeriesCount", Format: "number"},
		},
	}
}

type EvaluatedMetric struct {
	Label   string `json:"label"`
	Value   any    `json:"value"`
	Display string `json:"display"`
	Format  string `json:"format"`
	Percent float64 `json:"percent,omitempty"`
}

func (p *Provider) FetchData(ctx context.Context, req widgets.FetchRequest) (any, error) {
	if req.Integration == nil || req.Integration.BaseURL == "" {
		return nil, errors.New("aucune intégration associée à ce widget")
	}

	endpoints := parseEndpoints(req.Config["endpoints"])
	if len(endpoints) == 0 {
		if single, ok := req.Config["endpoint"].(string); ok && strings.TrimSpace(single) != "" {
			endpoints = []EndpointSpec{{Key: "main", Path: strings.TrimSpace(single)}}
		}
	}
	if len(endpoints) == 0 {
		return nil, errors.New("aucun endpoint configuré")
	}

	metrics := parseMetrics(req.Config["metrics"])
	payloads := make(map[string]any, len(endpoints))
	firstKey := endpoints[0].Key

	for _, ep := range endpoints {
		if ep.Path == "" {
			continue
		}
		data, err := FetchJSONWithSpec(ctx, req.Integration, ep)
		if err != nil {
			return nil, fmt.Errorf("endpoint %s: %w", ep.Path, err)
		}
		k := ep.Key
		if k == "" {
			k = "main"
		}
		payloads[k] = data
	}

	evaluated := make([]EvaluatedMetric, 0, len(metrics))
	for _, m := range metrics {
		epKey := m.Endpoint
		if epKey == "" {
			epKey = firstKey
		}
		root := payloads[epKey]
		rawVal, found := ExtractPath(root, m.Path)
		display, pct := FormatValue(rawVal, found, m.Format, m.Suffix)
		evaluated = append(evaluated, EvaluatedMetric{
			Label:   m.Label,
			Value:   rawVal,
			Display: display,
			Format:  m.Format,
			Percent: pct,
		})
	}

	iconName, _ := req.Config["icon"].(string)
	if iconName == "" {
		iconName = req.Integration.Type
	}

	return map[string]any{
		"status":   "online",
		"icon":     iconName,
		"base_url": strings.TrimRight(req.Integration.BaseURL, "/"),
		"metrics":  evaluated,
	}, nil
}

// FetchJSON exécute une requête GET authentifiée sur une intégration et décode le JSON.
func FetchJSON(ctx context.Context, ic *widgets.IntegrationConfig, relPath string) (any, error) {
	return FetchJSONWithSpec(ctx, ic, EndpointSpec{Path: relPath, Method: http.MethodGet})
}

// FetchJSONWithSpec exécute une requête HTTP (GET ou POST JSON avec headers optionnels et gestion auto du token CSRF 409 Transmission).
func FetchJSONWithSpec(ctx context.Context, ic *widgets.IntegrationConfig, ep EndpointSpec) (any, error) {
	fullURL, err := buildTargetURL(ic, ep.Path)
	if err != nil {
		return nil, err
	}

	method := strings.ToUpper(strings.TrimSpace(ep.Method))
	if method == "" {
		method = http.MethodGet
	}

	jar, _ := cookiejar.New(nil)
	client := &http.Client{
		Timeout: 6 * time.Second,
		Jar:     jar,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: ic.SkipTLSVerify}, //nolint:gosec
		},
	}

	// Authentification session native pour qBittorrent (cookie SID) et Nginx Proxy Manager (JWT)
	var dynamicBearer string
	switch strings.ToLower(strings.TrimSpace(ic.Type)) {
	case "qbittorrent":
		if u, p, ok := strings.Cut(ic.Secret, ":"); ok && u != "" {
			base := strings.TrimRight(strings.TrimSpace(ic.BaseURL), "/")
			form := url.Values{"username": {u}, "password": {p}}
			lreq, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v2/auth/login", strings.NewReader(form.Encode()))
			if err == nil {
				lreq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
				lreq.Header.Set("Referer", base)
				if lresp, lerr := client.Do(lreq); lerr == nil {
					_ = lresp.Body.Close()
				}
			}
		}
	case "nginx-proxy-manager":
		if u, p, ok := strings.Cut(ic.Secret, ":"); ok && u != "" {
			base := strings.TrimRight(strings.TrimSpace(ic.BaseURL), "/")
			bodyJSON, _ := json.Marshal(map[string]string{"identity": u, "secret": p})
			lreq, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/tokens", strings.NewReader(string(bodyJSON)))
			if err == nil {
				lreq.Header.Set("Content-Type", "application/json")
				if lresp, lerr := client.Do(lreq); lerr == nil {
					var tok struct {
						Token string `json:"token"`
					}
					_ = json.NewDecoder(lresp.Body).Decode(&tok)
					_ = lresp.Body.Close()
					dynamicBearer = tok.Token
				}
			}
		}
	}

	doRequest := func(extraHeader, extraVal string) (*http.Response, error) {
		var bodyReader io.Reader
		if ep.Body != "" && method != http.MethodGet && method != http.MethodHead {
			bodyReader = strings.NewReader(ep.Body)
		}
		httpReq, err := http.NewRequestWithContext(ctx, method, fullURL, bodyReader)
		if err != nil {
			return nil, err
		}
		httpReq.Header.Set("Accept", "application/json")
		httpReq.Header.Set("User-Agent", "DashDash-Homelab/1.3")
		if bodyReader != nil {
			httpReq.Header.Set("Content-Type", "application/json")
		}
		for k, v := range ep.Headers {
			if strings.TrimSpace(k) != "" {
				httpReq.Header.Set(k, v)
			}
		}
		if extraHeader != "" {
			httpReq.Header.Set(extraHeader, extraVal)
		}
		if dynamicBearer != "" {
			httpReq.Header.Set("Authorization", "Bearer "+dynamicBearer)
		} else if !strings.EqualFold(ic.Type, "qbittorrent") {
			applyAuthHeader(httpReq, ic)
		}
		return client.Do(httpReq)
	}

	resp, err := doRequest("", "")
	if err != nil {
		return nil, err
	}
	// Gestion transparente du handshake X-Transmission-Session-Id (HTTP 409)
	if resp.StatusCode == http.StatusConflict {
		if sessID := resp.Header.Get("X-Transmission-Session-Id"); sessID != "" {
			_ = resp.Body.Close()
			resp, err = doRequest("X-Transmission-Session-Id", sessID)
			if err != nil {
				return nil, err
			}
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return nil, err
	}

	var decoded any
	if err := json.Unmarshal(body, &decoded); err != nil {
		return nil, fmt.Errorf("réponse non-JSON: %w", err)
	}
	return decoded, nil
}

func buildTargetURL(ic *widgets.IntegrationConfig, relPath string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(ic.BaseURL), "/")
	if relPath != "" && !strings.HasPrefix(relPath, "/") && !strings.HasPrefix(relPath, "?") {
		relPath = "/" + relPath
	}
	raw := base + relPath
	u, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	if strings.EqualFold(ic.AuthType, "query") && ic.Secret != "" {
		param := ic.AuthHeader
		if param == "" {
			param = "api_key"
		}
		q := u.Query()
		q.Set(param, ic.Secret)
		u.RawQuery = q.Encode()
	}
	return u.String(), nil
}

func applyAuthHeader(req *http.Request, ic *widgets.IntegrationConfig) {
	if ic.Secret == "" {
		return
	}
	switch strings.ToLower(ic.AuthType) {
	case "none", "query":
		return
	case "bearer":
		req.Header.Set("Authorization", "Bearer "+ic.Secret)
	case "basic":
		req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(ic.Secret)))
	default: // "header"
		hdr := ic.AuthHeader
		if hdr == "" {
			hdr = "X-API-Key"
		}
		val := ic.Secret
		if ic.AuthPrefix != "" && !strings.HasPrefix(val, ic.AuthPrefix) {
			prefix := ic.AuthPrefix
			if strings.HasPrefix(prefix, "MediaBrowser Token=") {
				val = `MediaBrowser Token="` + strings.Trim(val, `"`) + `"`
			} else {
				val = prefix + val
				if strings.HasSuffix(prefix, `"`) && !strings.HasSuffix(val, `"`) {
					val += `"`
				}
			}
		}
		req.Header.Set(hdr, val)
	}
}

// ExtractPath extrait une valeur depuis un objet/tableau JSON via dot-path (ex: "data.0.cpu", "$len", "items.$len").
func ExtractPath(root any, path string) (any, bool) {
	path = strings.TrimSpace(path)
	if path == "" {
		return root, root != nil
	}

	curr := root
	parts := strings.Split(path, ".")
	for _, seg := range parts {
		if curr == nil {
			return nil, false
		}
		if seg == "$len" {
			switch typed := curr.(type) {
			case []any:
				return float64(len(typed)), true
			case map[string]any:
				return float64(len(typed)), true
			default:
				return 0, false
			}
		}

		switch typed := curr.(type) {
		case map[string]any:
			next, ok := typed[seg]
			if !ok {
				return nil, false
			}
			curr = next
		case []any:
			idx, err := strconv.Atoi(seg)
			if err != nil || idx < 0 || idx >= len(typed) {
				return nil, false
			}
			curr = typed[idx]
		default:
			return nil, false
		}
	}
	return curr, true
}

// FormatValue formate une valeur extraite selon le type demandé.
func FormatValue(val any, found bool, format, suffix string) (string, float64) {
	if !found || val == nil {
		return "—", 0
	}

	toNum := func(v any) (float64, bool) {
		switch n := v.(type) {
		case float64:
			return n, true
		case int:
			return float64(n), true
		case int64:
			return float64(n), true
		case string:
			f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
			return f, err == nil
		default:
			return 0, false
		}
	}

	switch format {
	case "bytes":
		if n, ok := toNum(val); ok {
			return formatBytes(n) + suffix, 0
		}
	case "percent", "progress":
		if n, ok := toNum(val); ok {
			// Si valeur entre 0 et 1 (ex: Proxmox cpu 0.14), convertir en 0..100
			if n > 0 && n <= 1.0 {
				n *= 100
			}
			if n < 0 {
				n = 0
			}
			if n > 100 {
				n = 100
			}
			return fmt.Sprintf("%.1f%%", n) + suffix, n
		}
	case "decimal":
		if n, ok := toNum(val); ok {
			return fmt.Sprintf("%.2f", n) + suffix, 0
		}
	case "number":
		if n, ok := toNum(val); ok {
			return fmt.Sprintf("%.0f", n) + suffix, 0
		}
	}

	return fmt.Sprintf("%v", val) + suffix, 0
}

func formatBytes(b float64) string {
	const unit = 1024.0
	if b < unit {
		return fmt.Sprintf("%.0f o", b)
	}
	div, exp := unit, 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	suffixes := []string{"Ko", "Mo", "Go", "To", "Po"}
	if exp >= len(suffixes) {
		exp = len(suffixes) - 1
	}
	return fmt.Sprintf("%.1f %s", b/div, suffixes[exp])
}

func parseEndpoints(raw any) []EndpointSpec {
	if raw == nil {
		return nil
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return nil
	}
	var out []EndpointSpec
	_ = json.Unmarshal(b, &out)
	return out
}

func parseMetrics(raw any) []MetricSpec {
	if raw == nil {
		return nil
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return nil
	}
	var out []MetricSpec
	_ = json.Unmarshal(b, &out)
	return out
}
