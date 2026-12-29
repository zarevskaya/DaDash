package icons

import (
	"regexp"
	"strings"
)

var (
	validSlugRe   = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	nonAlnumRe    = regexp.MustCompile(`[^a-z0-9]+`)
	diacriticsMap = strings.NewReplacer(
		"é", "e", "è", "e", "ê", "e", "ë", "e",
		"à", "a", "â", "a", "ä", "a",
		"î", "i", "ï", "i",
		"ô", "o", "ö", "o",
		"ù", "u", "û", "u", "ü", "u",
		"ç", "c", "ñ", "n",
	)
	knownAliases = map[string]string{
		"proxmox-ve":     "proxmox",
		"pihole":         "pi-hole",
		"adguard":        "adguard-home",
		"homeassistant":  "home-assistant",
		"nginx-proxy":    "nginx-proxy-manager",
		"npm":            "nginx-proxy-manager",
		"uptimekuma":     "uptime-kuma",
		"vaultwarden":    "vaultwarden",
		"bitwarden":      "bitwarden",
		"seerr":          "seerr",
		"jellyseerr":     "jellyseerr",
		"overseerr":      "overseerr",
		"qbittorrent":     "qbittorrent",
		"qbitorrent":      "qbittorrent",
		"qbit":            "qbittorrent",
		"portainer-ce":    "portainer",
		"portainer-be":    "portainer",
		"truenas-scale":   "truenas",
		"truenas-core":    "truenas",
		"synology-dsm":    "synology",
		"unifi-network":   "unifi",
		"paperless":       "paperless-ngx",
		"changedetection": "changedetection-io",
		"pbs":             "proxmox-backup-server",
		"opnsense":        "opnsense",
		"speedtest":       "speedtest-tracker",
		"forgejo":         "forgejo",
		"gitea":           "gitea",
	}
)

// IsValidSlug vérifie strictement qu'un slug est sûr (aucun path traversal ni SSRF).
func IsValidSlug(slug string) bool {
	if len(slug) == 0 || len(slug) > 64 {
		return false
	}
	return validSlugRe.MatchString(slug)
}

// NormalizeSlug transforme un nom d'application libre en slug normalisé.
func NormalizeSlug(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = strings.TrimSuffix(s, ".svg")
	s = diacriticsMap.Replace(s)
	s = nonAlnumRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if len(s) > 64 {
		s = strings.Trim(s[:64], "-")
	}
	return s
}

// CandidateSlugs génère une liste ordonnée de slugs candidats sûrs pour dashboard-icons.
// Ex: "Proxmox VE" -> ["proxmox", "proxmox-ve"]
func CandidateSlugs(input string) []string {
	primary := NormalizeSlug(input)
	if !IsValidSlug(primary) {
		return nil
	}

	seen := make(map[string]struct{})
	var candidates []string
	add := func(s string) {
		if !IsValidSlug(s) {
			return
		}
		if _, ok := seen[s]; ok {
			return
		}
		seen[s] = struct{}{}
		candidates = append(candidates, s)
	}

	if alias, ok := knownAliases[primary]; ok {
		add(alias)
	}
	add(primary)

	// Si le nom comporte plusieurs mots, tenter aussi le premier mot (ex: "komga-server" -> "komga")
	if idx := strings.IndexByte(primary, '-'); idx > 1 {
		first := primary[:idx]
		add(first)
	}

	return candidates
}
