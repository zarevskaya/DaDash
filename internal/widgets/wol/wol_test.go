package wol

import "testing"

func TestBuildMagicPacket(t *testing.T) {
	pkt, err := BuildMagicPacket("AA:BB:CC:DD:EE:FF")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(pkt) != 102 {
		t.Fatalf("expected 102 bytes, got %d", len(pkt))
	}
	for i := 0; i < 6; i++ {
		if pkt[i] != 0xFF {
			t.Fatalf("byte %d expected 0xFF, got %x", i, pkt[i])
		}
	}
	if pkt[6] != 0xAA || pkt[11] != 0xFF {
		t.Fatalf("unexpected MAC payload")
	}
	if _, err := BuildMagicPacket("not-a-mac"); err == nil {
		t.Fatal("expected error for invalid MAC")
	}
}
