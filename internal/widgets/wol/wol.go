package wol

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"strings"

	"dashdash/internal/widgets"
)

// Machine représente un équipement réveillable par Wake-on-LAN.
type Machine struct {
	Name      string `json:"name"`
	MAC       string `json:"mac"`
	Broadcast string `json:"broadcast,omitempty"`
}

type Provider struct{}

func New() *Provider { return &Provider{} }

func (p *Provider) Type() string { return "wol" }

func (p *Provider) Metadata() widgets.WidgetMeta {
	return widgets.WidgetMeta{
		Type:               "wol",
		Name:               "Wake-on-LAN",
		Description:        "Réveillez vos NAS, serveurs ou PC du réseau local en 1 clic (Magic Packet UDP).",
		Icon:               "power",
		DefaultColSpan:     4,
		DefaultCacheTTLSec: 0,
		Fields:             []widgets.ConfigField{},
	}
}

func (p *Provider) DefaultConfig() map[string]any {
	return map[string]any{
		"machines": []Machine{
			{Name: "NAS Principal", MAC: "AA:BB:CC:DD:EE:FF", Broadcast: "255.255.255.255"},
		},
	}
}

func (p *Provider) FetchData(_ context.Context, req widgets.FetchRequest) (any, error) {
	var machines []Machine
	if raw := req.Config["machines"]; raw != nil {
		if b, err := json.Marshal(raw); err == nil {
			_ = json.Unmarshal(b, &machines)
		}
	}
	return map[string]any{"machines": machines}, nil
}

// BuildMagicPacket construit un paquet Wake-on-LAN de 102 octets (6x 0xFF + 16x MAC).
func BuildMagicPacket(macStr string) ([]byte, error) {
	hw, err := net.ParseMAC(strings.TrimSpace(macStr))
	if err != nil {
		return nil, fmt.Errorf("adresse MAC invalide: %w", err)
	}
	if len(hw) != 6 {
		return nil, fmt.Errorf("adresse MAC 6 octets requise")
	}
	pkt := make([]byte, 102)
	for i := 0; i < 6; i++ {
		pkt[i] = 0xFF
	}
	for i := 0; i < 16; i++ {
		copy(pkt[6+i*6:], hw)
	}
	return pkt, nil
}

// SendMagicPacket envoie le Magic Packet UDP (port 9) sur l'adresse de broadcast.
func SendMagicPacket(macStr, broadcast string) error {
	pkt, err := BuildMagicPacket(macStr)
	if err != nil {
		return err
	}
	bcast := strings.TrimSpace(broadcast)
	if bcast == "" {
		bcast = "255.255.255.255"
	}
	addr, err := net.ResolveUDPAddr("udp4", net.JoinHostPort(bcast, "9"))
	if err != nil {
		return fmt.Errorf("adresse broadcast invalide: %w", err)
	}
	conn, err := net.DialUDP("udp4", nil, addr)
	if err != nil {
		return fmt.Errorf("ouverture socket UDP impossible: %w", err)
	}
	defer conn.Close()
	_, err = conn.Write(pkt)
	return err
}
