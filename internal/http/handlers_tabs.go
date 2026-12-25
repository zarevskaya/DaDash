package httpapi

import (
	"net/http"
	"strings"

	"dashdash/internal/crypto"

	"github.com/go-chi/chi/v5"
)

type TabDTO struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Icon     string `json:"icon"`
	Position int    `json:"position"`
}

func (s *Server) handleListTabs(w http.ResponseWriter, _ *http.Request) {
	rows, err := s.store.DB.Query(`SELECT id, name, icon, position FROM tabs ORDER BY position ASC, name ASC`)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur lecture onglets")
		return
	}
	defer rows.Close()

	list := make([]TabDTO, 0)
	for rows.Next() {
		var t TabDTO
		if err := rows.Scan(&t.ID, &t.Name, &t.Icon, &t.Position); err != nil {
			writeError(w, http.StatusInternalServerError, "erreur scan onglet")
			return
		}
		list = append(list, t)
	}
	if len(list) == 0 {
		list = append(list, TabDTO{ID: "tab-default", Name: "Accueil", Icon: "layout-grid", Position: 0})
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateTab(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
		Icon string `json:"icon"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "nom d'onglet requis")
		return
	}
	icon := strings.TrimSpace(body.Icon)
	if icon == "" {
		icon = "layout-grid"
	}
	var maxPos int
	_ = s.store.DB.QueryRow(`SELECT COALESCE(MAX(position), -1) FROM tabs`).Scan(&maxPos)

	id := crypto.NewID()
	name := strings.TrimSpace(body.Name)
	_, err := s.store.DB.Exec(`INSERT INTO tabs (id, name, icon, position) VALUES (?, ?, ?, ?)`, id, name, icon, maxPos+1)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur création onglet")
		return
	}
	writeJSON(w, http.StatusCreated, TabDTO{ID: id, Name: name, Icon: icon, Position: maxPos + 1})
}

func (s *Server) handleUpdateTab(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var body struct {
		Name string `json:"name"`
		Icon string `json:"icon"`
	}
	if err := decodeJSON(r, &body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "nom d'onglet requis")
		return
	}
	icon := strings.TrimSpace(body.Icon)
	if icon == "" {
		icon = "layout-grid"
	}
	res, err := s.store.DB.Exec(`UPDATE tabs SET name = ?, icon = ? WHERE id = ?`, strings.TrimSpace(body.Name), icon, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur mise à jour onglet")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeError(w, http.StatusNotFound, "onglet introuvable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"updated": true})
}

func (s *Server) handleDeleteTab(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var count int
	if err := s.store.DB.QueryRow(`SELECT COUNT(*) FROM tabs`).Scan(&count); err != nil || count <= 1 {
		writeError(w, http.StatusBadRequest, "impossible de supprimer le dernier onglet")
		return
	}

	var fallbackID string
	if err := s.store.DB.QueryRow(`SELECT id FROM tabs WHERE id != ? ORDER BY position ASC LIMIT 1`, id).Scan(&fallbackID); err != nil {
		writeError(w, http.StatusInternalServerError, "aucun onglet de repli trouvé")
		return
	}

	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()

	// Rapatrie les widgets de l'onglet supprimé vers le premier onglet restant (aucune perte de données)
	if _, err := tx.Exec(`UPDATE widgets SET tab_id = ? WHERE tab_id = ?`, fallbackID, id); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur déplacement widgets")
		return
	}
	if _, err := tx.Exec(`DELETE FROM tabs WHERE id = ?`, id); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur suppression onglet")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "fallback_tab_id": fallbackID})
}

func (s *Server) handleReorderTabs(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Order []string `json:"order"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "JSON invalide")
		return
	}
	tx, err := s.store.DB.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "erreur transaction")
		return
	}
	defer func() { _ = tx.Rollback() }()
	for idx, id := range body.Order {
		_, _ = tx.Exec(`UPDATE tabs SET position = ? WHERE id = ?`, idx, id)
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "erreur commit")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reordered": true})
}
