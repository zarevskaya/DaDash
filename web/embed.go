package web

import (
	"embed"
	"io/fs"
)

//go:embed dist/*
var distFS embed.FS

// DistFS retourne le sous-système de fichiers statiques embarqué dans le binaire.
func DistFS() (fs.FS, error) {
	return fs.Sub(distFS, "dist")
}
