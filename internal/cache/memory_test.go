package cache

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestSingleflightAndTTL(t *testing.T) {
	c := New()
	var calls atomic.Int32

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res, err := c.GetOrFetch("k1", 50*time.Millisecond, false, func() (any, error) {
				calls.Add(1)
				time.Sleep(15 * time.Millisecond)
				return "value", nil
			})
			if err != nil || res.Value != "value" {
				t.Errorf("unexpected result: %v, %v", res, err)
			}
		}()
	}
	wg.Wait()

	if calls.Load() != 1 {
		t.Fatalf("expected singleflight to deduplicate to 1 call, got %d", calls.Load())
	}

	time.Sleep(60 * time.Millisecond)
	if _, _, ok := c.Get("k1"); ok {
		t.Fatal("expected entry to expire after TTL")
	}
	if v, _, ok := c.GetStale("k1"); !ok || v != "value" {
		t.Fatal("expected GetStale to return last known value")
	}
}
