package httpapi

import (
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"strings"

	"dashdash/internal/icons"

	"github.com/go-chi/chi/v5"
)

func buildInitialsSVG(rawName string) []byte {
	clean := strings.TrimSpace(rawName)
	parts := strings.Fields(clean)
	initials := "?"
	if len(parts) >= 2 {
		r1 := []rune(parts[0])
		r2 := []rune(parts[1])
		if len(r1) > 0 && len(r2) > 0 {
			initials = strings.ToUpper(string(r1[0]) + string(r2[0]))
		}
	} else if len(parts) == 1 {
		r := []rune(parts[0])
		if len(r) >= 2 {
			initials = strings.ToUpper(string(r[:2]))
		} else if len(r) == 1 {
			initials = strings.ToUpper(string(r[:1]))
		}
	}
	safe := html.EscapeString(initials)
	svg := fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#6366f1" fill-opacity="0.18"/><text x="32" y="34" dominant-baseline="central" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="24" font-weight="700" fill="#818cf8">%s</text></svg>`, safe)
	return []byte(svg)
}

func (s *Server) handleGetIcon(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	data, slug, mimeType, err := s.icons.GetIcon(r.Context(), name)
	if err != nil {
		// Retourne un SVG d'initiales en 200 OK pour éviter tout bruit 404 dans la console navigateur.
		w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
		w.Header().Set("X-Dadash-Icon-Fallback", "initials")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buildInitialsSVG(name))
		return
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "public, max-age=604800")
	if strings.Contains(mimeType, "svg") {
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
	}
	w.Header().Set("X-DashDash-Icon-Slug", slug)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleUploadIcon(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "fichier trop volumineux (max 512 Ko)")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "champ 'file' requis")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, 512*1024+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "erreur lecture fichier")
		return
	}

	name := strings.TrimSpace(r.FormValue("name"))
	if name == "" && header != nil {
		name = strings.TrimSuffix(header.Filename, ".svg")
		name = strings.TrimSuffix(name, ".png")
		name = strings.TrimSuffix(name, ".webp")
	}

	contentType := http.DetectContentType(data)
	if header != nil && strings.HasSuffix(strings.ToLower(header.Filename), ".svg") {
		contentType = "image/svg+xml"
	}

	slug, err := s.icons.SaveUploaded(name, data, contentType)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"slug": slug,
		"url":  "/api/icons/" + slug,
	})
}

func (s *Server) handleListIcons(w http.ResponseWriter, _ *http.Request) {
	items, err := s.icons.ListLocal()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture icônes")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleDeleteIcon(w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	if err := s.icons.DeleteLocal(name); err != nil {
		if errors.Is(err, icons.ErrIconNotFound) {
			writeError(w, http.StatusNotFound, "icône introuvable")
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}
