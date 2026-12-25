package cache

import (
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

type entry struct {
	value     any
	cachedAt  time.Time
	expiresAt time.Time
}

// Memory est un cache mémoire thread-safe avec TTL et déduplication singleflight.
type Memory struct {
	mu    sync.RWMutex
	items map[string]entry
	sf    singleflight.Group
}

// New crée une nouvelle instance de cache mémoire.
func New() *Memory {
	return &Memory{
		items: make(map[string]entry),
	}
}

// Get retourne la valeur si elle est présente et non expirée.
func (m *Memory) Get(key string) (any, time.Time, bool) {
	m.mu.RLock()
	e, ok := m.items[key]
	m.mu.RUnlock()
	if !ok || time.Now().After(e.expiresAt) {
		return nil, time.Time{}, false
	}
	return e.value, e.cachedAt, true
}

// GetStale retourne la dernière valeur connue même si elle est expirée (fallback dégradé).
func (m *Memory) GetStale(key string) (any, time.Time, bool) {
	m.mu.RLock()
	e, ok := m.items[key]
	m.mu.RUnlock()
	if !ok {
		return nil, time.Time{}, false
	}
	return e.value, e.cachedAt, true
}

// Set enregistre une valeur avec un TTL donné.
func (m *Memory) Set(key string, value any, ttl time.Duration) time.Time {
	now := time.Now()
	m.mu.Lock()
	m.items[key] = entry{
		value:     value,
		cachedAt:  now,
		expiresAt: now.Add(ttl),
	}
	m.mu.Unlock()
	return now
}

// Delete supprime une entrée du cache.
func (m *Memory) Delete(key string) {
	m.mu.Lock()
	delete(m.items, key)
	m.mu.Unlock()
}

// DeletePrefix supprime toutes les entrées commençant par prefix.
func (m *Memory) DeletePrefix(prefix string) {
	m.mu.Lock()
	for k := range m.items {
		if strings.HasPrefix(k, prefix) {
			delete(m.items, k)
		}
	}
	m.mu.Unlock()
}

// FetchResult regroupe le résultat d'un GetOrFetch.
type FetchResult struct {
	Value    any
	CachedAt time.Time
	FromHit  bool
}

// GetOrFetch retourne l'entrée en cache ou exécute fn une seule fois en parallèle (singleflight).
func (m *Memory) GetOrFetch(key string, ttl time.Duration, forceRefresh bool, fn func() (any, error)) (*FetchResult, error) {
	if !forceRefresh {
		if v, at, ok := m.Get(key); ok {
			return &FetchResult{Value: v, CachedAt: at, FromHit: true}, nil
		}
	}

	res, err, _ := m.sf.Do(key, func() (any, error) {
		if !forceRefresh {
			if v, at, ok := m.Get(key); ok {
				return &FetchResult{Value: v, CachedAt: at, FromHit: true}, nil
			}
		}
		val, fetchErr := fn()
		if fetchErr != nil {
			return nil, fetchErr
		}
		at := m.Set(key, val, ttl)
		return &FetchResult{Value: val, CachedAt: at, FromHit: false}, nil
	})
	if err != nil {
		return nil, err
	}
	return res.(*FetchResult), nil
}
