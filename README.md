<p align="center">
  <img src="web/dist/icon.svg" alt="DaDash" width="96" />
</p>

<h1 align="center">DaDash</h1>

<p align="center">
  <a href="https://github.com/zarevskaya/DaDash/releases"><img src="https://img.shields.io/badge/version-2.5.5-blue" alt="Version 2.5.5"></a>
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED" alt="Docker Compose">
  <img src="https://img.shields.io/badge/Go-1.24-00ADD8" alt="Go 1.24">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-lightgrey" alt="Licence MIT"></a>
</p>

<p align="center">
  <strong>Un tableau de bord simple et rapide pour regrouper vos services auto-hébergés.</strong><br />
  Tout tient dans un seul conteneur Docker : raccourcis, widgets modulaires, suivi de disponibilité, alertes et 50+ intégrations prêtes à l'emploi.
</p>

---

## Aperçu

<p align="center">
  <img src="screenshots/preview.png" alt="Aperçu du tableau de bord DaDash" width="100%" />
</p>

---

## Fonctionnalités

### Interface & Ergonomie
- **Grille libre 2D en demi-unités (`0.5×0.5`, `1×1`, `1.5×1`, …)** redimensionnable et réorganisable par glisser-déposer, avec **grille mobile 4 colonnes** et option **« Masquer sur mobile » + ordre mobile** par widget et par catégorie.
- **Widgets fluides & auto-adaptatifs** : en-tête unifié avec pastille de statut, hauteur auto-ajustée au contenu sur PC et mobile, et 3 modes automatiques (*Compact*, *Standard*, *Large 2 colonnes*) selon la taille réelle de la tuile.
- **Panneau Intégrations moderne** : vue 2 onglets (*Mes services* en cartes 2 colonnes avec santé/latence en direct + bouton *+ Widget*, et *Ajouter une app* avec catalogue filtrable par catégorie + connexion côte à côte) et **ajout en 1 étape** depuis `+ Widget` sans champs techniques `endpoint`/`metric`.
- **Thèmes visuels sombres & clairs** : Par défaut, OLED Noir pur, Espresso Café, Catppuccin (Mocha/Latte), Gruvbox, Nord, Tokyo Night, Dracula, Rosé Pine, Everforest + couleur d'accentuation *Du thème (auto)* ou personnalisée.
- **Vrai glassmorphism** : opacité du fond des cartes (`0 %` à `100 %`) et flou configurables globalement **et par tuile**.
- **Onglets contextuels** (glisser-déposer pour réordonner ou déplacer un widget entre onglets) et **Mode Kiosque** (`Alt+K`).
- **PWA installable**

### Widgets inclus
| Widget | Description |
|---|---|
| **Applications & Favoris** | Raccourcis par catégories, modes *Icône + nom + URL*, *Icône + nom*, *Icône + URL* ou *Icône seule*, icônes auto (`svg`/`png`/`webp` depuis `dashboard-icons`) ou importées. |
| **Horloge & Date** | Multi-fuseaux, affichage indépendant de chaque élément (heure, secondes, date longue/courte, fuseau), disposition empilée/auto/horizontale. |
| **Météo locale** | Open-Meteo (sans clé API), options indépendantes (température, icône, ville, état, détails, prévisions 3 jours). |
| **Statut des services (Uptime)** | Disponibilité temps réel, latence et **mini barres d'historique 24h** stockées en SQLite. |
| **Conteneurs Docker** | Liste des conteneurs, **start / stop / restart** et **logs rapides** (100 dernières lignes, lecture seule — requiert `/var/run/docker.sock`). |
| **Santé Serveur** | CPU, RAM, disque, uptime et résumé Docker. |
| **API Universelle (REST/JSON)** | Connecte n'importe quelle API JSON (GET/POST, headers personnalisés, dot-path) avec **50+ presets**. |
| **Actions rapides (Webhooks)** | Boutons HTTP (`GET`/`POST`/`PUT`/`DELETE`) exécutés côté serveur avec headers et corps JSON. |
| **Page embarquée (iframe)** | Grafana, caméras, outils locaux (plein écran et sandbox optionnels). |
| **Calendrier (iCal / .ics)** | Flux Radarr, Sonarr, Nextcloud, Google Calendar. |
| **Notes Markdown**, **RSS**, **Wake-on-LAN** | Utilitaires intégrés. |
| **Intégrations natives** | **Jellyfin**, **Immich**, **Komga**, **Audiobookshelf**, **Radarr**, **Sonarr**, **Seerr**, **Téléchargements (qBittorrent / SABnzbd)** avec pause/reprise, **DNS & Bloqueur (AdGuard Home / Pi-hole)** avec pause 5 min, **Proxmox VE** et **Proxmox Backup Server (PBS)**. |

### Intégrations API (50+ presets)
Jellyfin, Immich, Komga, Plex, Emby, Seerr, Tautulli, Audiobookshelf, Kavita, Radarr, Sonarr, Lidarr, Readarr, Prowlarr, Bazarr, autobrr, SABnzbd, NZBGet, **Transmission (JSON-RPC)**, **qBittorrent (cookie login)**, AdGuard Home, Pi-hole, **Nginx Proxy Manager (JWT login)**, Traefik, Glances, Netdata, Prometheus, Grafana, Uptime Kuma, Speedtest Tracker, Tailscale, OPNsense, Proxmox VE, Proxmox Backup Server, Portainer, Syncthing, TrueNAS, Home Assistant, **Nextcloud**, Paperless-ngx, Gitea / Forgejo, GitLab, GitHub, Authentik, Cloudflare, Miniflux, Gotify, Linkding, changedetection.io, n8n, Mealie, Vikunja…

### Healthcheck, Alertes & Historique
- **Suivi automatique en arrière-plan** : vérification régulière de vos services (compatible SSO / pages protégées) avec latence et **historique de disponibilité sur 7 jours**.
- **Alertes automatiques** en cas de coupure ou de retour en ligne, avec **seuil anti-faux-positifs** (nombre d'échecs consécutifs) vers **ntfy**, **Discord**, **Gotify**, **Telegram** ou **Webhook**.

### Sécurité & Sauvegardes
- Clés API chiffrées au repos (**AES-256-GCM**).
- Protection par mot de passe et **SSO / Forward Auth** (Authentik, Authelia, Pocket ID) avec rôles `admin` / `viewer`.
- **Export / Import JSON** (avec option chiffrée par mot de passe pour les clés d'intégrations).
- **Sauvegardes automatiques SQLite** dans `data/backups/` avec rotation et **restauration depuis l'interface**.

---

## Déploiement rapide (Docker Compose)

Prérequis : **Docker** et **Docker Compose** (image multi-arch `linux/amd64` & `linux/arm64` publiée automatiquement sur GHCR).

1. Créez un dossier, téléchargez les fichiers de configuration, générez la clé maître et préparez le dossier de données :
   ```bash
   mkdir -p dadash && cd dadash
   curl -fsSLO https://raw.githubusercontent.com/zarevskaya/DaDash/main/docker-compose.yml
   curl -fsSLO https://raw.githubusercontent.com/zarevskaya/DaDash/main/.env.example
   cp -n .env.example .env && chmod 600 .env
   sed -i "s|^DASHBOARD_MASTER_KEY=.*|DASHBOARD_MASTER_KEY=$(openssl rand -hex 32)|" .env
   mkdir -p data/icons data/backups && chown -R 10001:10001 data
   ```
   *(Sans `DASHBOARD_MASTER_KEY`, DaDash en génère automatiquement une dans `data/.master.key`.)*
2. Téléchargez l'image et démarrez DaDash :
   ```bash
   docker compose pull
   docker compose up -d
   docker compose logs --tail=30 dashdash
   ```
3. Ouvrez `http://<IP-du-serveur>:8085` dans votre navigateur (port configurable via `DASHBOARD_PORT` dans `.env`).

> **Important :** conservez une copie de `.env` (au moins `DASHBOARD_MASTER_KEY=`) ou de `data/.master.key`. Sans elle, vos clés API chiffrées deviennent illisibles.  
> **Construire localement** : `git clone https://github.com/zarevskaya/DaDash.git && cd DaDash`, décommentez `build: .` dans `docker-compose.yml`, puis `docker compose up -d --build`.  
> **Optionnel (widget Docker)** : pour activer la liste, les actions et les logs Docker, montez `/var/run/docker.sock:/var/run/docker.sock` dans `docker-compose.yml`.

### Mettre à jour

Depuis le dossier de DaDash (celui qui contient `.env` et `data/`) :

```bash
docker compose pull
docker compose up -d
```

Vos réglages (`.env`) et vos données (`data/`) sont conservés.

### Variables d'environnement principales
| Variable | Défaut | Description |
|---|---|---|
| `DASHBOARD_PORT` | `8085` | Port exposé sur l'hôte |
| `TZ` | `Europe/Paris` | Fuseau horaire par défaut |
| `DASHBOARD_MASTER_KEY` | *(auto-générée)* | Clé maître AES-256-GCM (persistée dans `data/.master.key` si vide) |
| `WIDGET_TIMEOUT_SEC` | `5` | Timeout des requêtes widgets |
| `HEALTHCHECK_INTERVAL_SEC` | `30` | Intervalle du moniteur healthcheck |
| `HEALTHCHECK_INSECURE_TLS` | `true` | Accepter les certificats locaux auto-signés |
| `TRUSTED_PROXIES` | *(vide)* | IP/CIDR du reverse proxy autorisés pour les en-têtes SSO / IP client |

---

## Développement & Tests

```bash
go test ./internal/... ./cmd/...
go build ./cmd/server
```
