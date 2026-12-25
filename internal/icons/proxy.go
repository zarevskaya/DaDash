package icons

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	upstreamBaseURL     = "https://raw.githubusercontent.com/homarr-labs/dashboard-icons/main/svg/%s.svg"
	upstreamPNGBaseURL  = "https://raw.githubusercontent.com/homarr-labs/dashboard-icons/main/png/%s.png"
	upstreamWebPBaseURL = "https://raw.githubusercontent.com/homarr-labs/dashboard-icons/main/webp/%s.webp"
	maxSVGBytes         = 512 * 1024 // 512 Ko max par icône
	negativeTTL         = 1 * time.Hour
)

// ErrIconNotFound indique qu'aucune icône n'a été trouvée localement ni sur GitHub.
var ErrIconNotFound = errors.New("icon not found")

// Proxy gère le téléchargement sécurisé et le cache local des icônes SVG.
type Proxy struct {
	iconsDir   string
	httpClient *http.Client
	mu         sync.RWMutex
	missing    map[string]time.Time
}

// NewProxy crée un nouveau proxy d'icônes avec stockage persistant dans iconsDir.
func NewProxy(iconsDir string) (*Proxy, error) {
	if err := os.MkdirAll(iconsDir, 0o750); err != nil {
		return nil, fmt.Errorf("create icons dir: %w", err)
	}
	return &Proxy{
		iconsDir: iconsDir,
		httpClient: &http.Client{
			Timeout: 5 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				// Interdit les redirections hors GitHub raw
				if req.URL.Host != "raw.githubusercontent.com" {
					return errors.New("unexpected redirect host")
				}
				if len(via) >= 2 {
					return errors.New("too many redirects")
				}
				return nil
			},
		},
		missing: make(map[string]time.Time),
	}, nil
}

// GetSVG résout le nom d'application, sert depuis le cache disque ou télécharge depuis dashboard-icons.
func (p *Proxy) GetSVG(ctx context.Context, rawName string) ([]byte, string, error) {
	candidates := CandidateSlugs(rawName)
	if len(candidates) == 0 {
		return nil, "", ErrIconNotFound
	}

	// 1. Vérifier d'abord le cache disque local pour tous les candidats (fonctionne 100% hors-ligne)
	for _, slug := range candidates {
		if data, ok := p.readLocal(slug); ok {
			return data, slug, nil
		}
	}

	// 2. Sinon tenter le téléchargement depuis dashboard-icons
	for _, slug := range candidates {
		if p.isMarkedMissing(slug) {
			continue
		}
		data, err := p.fetchUpstream(ctx, slug)
		if err == nil {
			_ = p.writeLocal(slug, data)
			return data, slug, nil
		}
		if errors.Is(err, ErrIconNotFound) {
			p.markMissing(slug)
		}
	}

	return nil, "", ErrIconNotFound
}

// GetIcon résout une icône locale uploadée (PNG/WebP/SVG) ou télécharge un SVG depuis dashboard-icons.
func (p *Proxy) GetIcon(ctx context.Context, rawName string) ([]byte, string, string, error) {
	candidates := CandidateSlugs(rawName)
	if len(candidates) == 0 {
		return nil, "", "", ErrIconNotFound
	}

	// 1. Vérifier les icônes locales (SVG, PNG, WebP)
	exts := []struct {
		ext  string
		mime string
	}{
		{".svg", "image/svg+xml; charset=utf-8"},
		{".png", "image/png"},
		{".webp", "image/webp"},
	}
	for _, slug := range candidates {
		for _, e := range exts {
			if data, ok := p.readLocalExt(slug, e.ext); ok {
				return data, slug, e.mime, nil
			}
		}
	}

	// 2. Fallback sur le proxy GitHub dashboard-icons : svg -> png -> webp
	remoteFormats := []struct {
		urlTpl string
		ext    string
		mime   string
		check  func([]byte) bool
	}{
		{upstreamBaseURL, ".svg", "image/svg+xml; charset=utf-8", isSafeSVG},
		{upstreamPNGBaseURL, ".png", "image/png", isValidPNG},
		{upstreamWebPBaseURL, ".webp", "image/webp", isValidWebP},
	}

	for _, slug := range candidates {
		if p.isMarkedMissing(slug) {
			continue
		}
		found := false
		for _, rf := range remoteFormats {
			data, err := p.fetchUpstreamFormat(ctx, fmt.Sprintf(rf.urlTpl, slug), rf.check)
			if err == nil {
				_ = p.writeLocalExt(slug, rf.ext, data)
				return data, slug, rf.mime, nil
			}
			if !errors.Is(err, ErrIconNotFound) {
				found = true // erreur réseau temporaire, ne pas mettre en cache négatif
			}
		}
		if !found {
			p.markMissing(slug)
		}
	}

	return nil, "", "", ErrIconNotFound
}

// SaveUploaded valide et enregistre une icône uploadée (SVG, PNG ou WebP) dans /app/data/icons/.
func (p *Proxy) SaveUploaded(rawName string, data []byte, contentType string) (string, error) {
	if len(data) == 0 || len(data) > 512*1024 {
		return "", errors.New("taille d'icône invalide (max 512 Ko)")
	}
	slug := NormalizeSlug(rawName)
	if !IsValidSlug(slug) {
		slug = "custom-icon"
	}
	if !strings.HasPrefix(slug, "custom-") {
		slug = "custom-" + slug
	}
	if len(slug) > 64 {
		slug = strings.Trim(slug[:64], "-")
	}

	var ext string
	switch {
	case strings.Contains(contentType, "svg") || isSafeSVG(data):
		if !isSafeSVG(data) {
			return "", errors.New("fichier SVG invalide ou non sûr")
		}
		ext = ".svg"
	case strings.Contains(contentType, "png") || (len(data) >= 8 && string(data[:8]) == "\x89PNG\r\n\x1a\n"):
		ext = ".png"
	case strings.Contains(contentType, "webp") || (len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP"):
		ext = ".webp"
	default:
		return "", errors.New("format non supporté (SVG, PNG ou WebP uniquement)")
	}

	path, err := p.safePathExt(slug, ext)
	if err != nil {
		return "", err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
		return "", err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return "", err
	}
	return slug, nil
}

// UploadedIcon représente une icône personnalisée ou mise en cache localement.
type UploadedIcon struct {
	Slug   string `json:"slug"`
	Ext    string `json:"ext"`
	Size   int64  `json:"size"`
	URL    string `json:"url"`
	Source string `json:"source"` // "uploaded" (importée manuellement) ou "cache" (téléchargée depuis GitHub)
}

// ListLocal liste les icônes présentes dans le répertoire local en distinguant source importée et cache GitHub.
func (p *Proxy) ListLocal() ([]UploadedIcon, error) {
	entries, err := os.ReadDir(p.iconsDir)
	if err != nil {
		return nil, err
	}
	out := make([]UploadedIcon, 0)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		ext := strings.ToLower(filepath.Ext(name))
		if ext != ".svg" && ext != ".png" && ext != ".webp" {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		slug := strings.TrimSuffix(name, filepath.Ext(name))
		source := "cache"
		if strings.HasPrefix(slug, "custom-") {
			source = "uploaded"
		}
		out = append(out, UploadedIcon{
			Slug:   slug,
			Ext:    ext,
			Size:   info.Size(),
			URL:    "/api/icons/" + slug,
			Source: source,
		})
	}
	return out, nil
}

// DeleteLocal supprime une icône locale du cache disque.
func (p *Proxy) DeleteLocal(rawSlug string) error {
	slug := NormalizeSlug(rawSlug)
	if !IsValidSlug(slug) {
		return errors.New("slug invalide")
	}
	removed := false
	for _, ext := range []string{".svg", ".png", ".webp"} {
		path, err := p.safePathExt(slug, ext)
		if err != nil {
			continue
		}
		if err := os.Remove(path); err == nil {
			removed = true
		}
	}
	if !removed {
		return ErrIconNotFound
	}
	return nil
}

func (p *Proxy) safePathExt(slug, ext string) (string, error) {
	if !IsValidSlug(slug) {
		return "", errors.New("invalid slug")
	}
	filename := filepath.Base(slug + ext)
	full := filepath.Join(p.iconsDir, filename)
	cleanDir := filepath.Clean(p.iconsDir) + string(os.PathSeparator)
	if !strings.HasPrefix(filepath.Clean(full), cleanDir) {
		return "", errors.New("path traversal detected")
	}
	return full, nil
}

func (p *Proxy) readLocalExt(slug, ext string) ([]byte, bool) {
	path, err := p.safePathExt(slug, ext)
	if err != nil {
		return nil, false
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	return data, true
}

func (p *Proxy) safePath(slug string) (string, error) {
	if !IsValidSlug(slug) {
		return "", errors.New("invalid slug")
	}
	filename := filepath.Base(slug + ".svg")
	full := filepath.Join(p.iconsDir, filename)
	cleanDir := filepath.Clean(p.iconsDir) + string(os.PathSeparator)
	if !strings.HasPrefix(filepath.Clean(full), cleanDir) {
		return "", errors.New("path traversal detected")
	}
	return full, nil
}

func (p *Proxy) readLocal(slug string) ([]byte, bool) {
	path, err := p.safePath(slug)
	if err != nil {
		return nil, false
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	return data, true
}

func (p *Proxy) writeLocalExt(slug, ext string, data []byte) error {
	path, err := p.safePathExt(slug, ext)
	if err != nil {
		return err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}

func (p *Proxy) fetchUpstreamFormat(ctx context.Context, url string, validator func([]byte) bool) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Dadash-Homelab/1.3")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrIconNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("upstream status %d", resp.StatusCode)
	}

	limited := io.LimitReader(resp.Body, maxSVGBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data) > maxSVGBytes {
		return nil, errors.New("invalid icon size")
	}
	if validator != nil && !validator(data) {
		return nil, errors.New("unsafe or invalid icon payload")
	}
	return data, nil
}

func isValidPNG(data []byte) bool {
	return len(data) >= 8 && string(data[:8]) == "\x89PNG\r\n\x1a\n"
}

func isValidWebP(data []byte) bool {
	return len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP"
}

func (p *Proxy) writeLocal(slug string, data []byte) error {
	path, err := p.safePath(slug)
	if err != nil {
		return err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, 0o640); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}

func (p *Proxy) fetchUpstream(ctx context.Context, slug string) ([]byte, error) {
	if !IsValidSlug(slug) {
		return nil, ErrIconNotFound
	}
	url := fmt.Sprintf(upstreamBaseURL, slug)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "DashDash-Homelab/1.0")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrIconNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("upstream status %d", resp.StatusCode)
	}

	limited := io.LimitReader(resp.Body, maxSVGBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data) > maxSVGBytes {
		return nil, errors.New("invalid svg size")
	}
	if !isSafeSVG(data) {
		return nil, errors.New("unsafe or invalid svg payload")
	}
	return data, nil
}

// isSafeSVG vérifie que le fichier est bien un SVG et ne contient pas de vecteurs XSS évidents.
func isSafeSVG(data []byte) bool {
	lower := bytes.ToLower(data)
	if !bytes.Contains(lower, []byte("<svg")) {
		return false
	}
	forbidden := [][]byte{
		[]byte("<script"),
		[]byte("javascript:"),
		[]byte("onload="),
		[]byte("onerror="),
		[]byte("<foreignobject"),
	}
	for _, bad := range forbidden {
		if bytes.Contains(lower, bad) {
			return false
		}
	}
	return true
}

func (p *Proxy) isMarkedMissing(slug string) bool {
	p.mu.RLock()
	until, ok := p.missing[slug]
	p.mu.RUnlock()
	if !ok {
		return false
	}
	return time.Now().Before(until)
}

func (p *Proxy) markMissing(slug string) {
	p.mu.Lock()
	p.missing[slug] = time.Now().Add(negativeTTL)
	p.mu.Unlock()
}
