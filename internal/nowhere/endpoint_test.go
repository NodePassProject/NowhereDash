package nowhere

import (
	"net/url"
	"reflect"
	"testing"

	"NowhereDash/internal/models"
)

func TestNW3EndpointRoundTrip(t *testing.T) {
	for _, test := range []struct{ input, canonical, network string }{
		{"portal://0123456789abcdef0123456789abcdef@:2000", "*:2000", "mix"},
		{"portal://0123456789abcdef0123456789abcdef@*/udp:2017/tcp:2006", "*/tcp:2006/udp:2017", "mix"},
		{"portal://0123456789abcdef0123456789abcdef@*/tcp:2000/udp:2000", "*:2000", "mix"},
		{"portal://0123456789abcdef0123456789abcdef@*/tcp4:2006/udp6:2017", "*/tcp4:2006/udp6:2017", "mix"},
		{"portal://0123456789abcdef0123456789abcdef@[2001:db8::1]/udp6:2017", "[2001:db8::1]/udp6:2017", "udp"},
		{"portal://0123456789abcdef0123456789abcdef@192.0.2.1/tcp4:2006", "192.0.2.1/tcp4:2006", "tcp"},
		{"portal://0123456789abcdef0123456789abcdef@*:2000?net=tcp&alpn=custom", "*:2000", "mix"},
	} {
		t.Run(test.input, func(t *testing.T) {
			portal, err := ParsePortalURL(test.input)
			if err != nil {
				t.Fatal(err)
			}
			endpoint := EndpointFromTunnel(*portal)
			if endpoint.Canonical() != test.canonical || endpoint.Network() != test.network {
				t.Fatalf("unexpected endpoint: %+v", endpoint)
			}
			rebuilt := BuildTunnelURLs(*portal)
			reparsed, err := ParsePortalURL(rebuilt)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(endpoint, EndpointFromTunnel(*reparsed)) {
				t.Fatalf("endpoint changed: %s", rebuilt)
			}
			parsed, _ := url.Parse(rebuilt)
			if parsed.Query().Has("net") || parsed.Query().Has("alpn") || valueOr(reparsed.ALPN, "") != "nw3" {
				t.Fatalf("removed parameters survived: %s", rebuilt)
			}
		})
	}
}

func TestNW3InvalidEndpointsAndOptions(t *testing.T) {
	for _, input := range []string{
		"portal://0123456789abcdef0123456789abcdef@host:2000/tcp:2006", "portal://0123456789abcdef0123456789abcdef@host/tcp:2006/", "portal://0123456789abcdef0123456789abcdef@host/tcp:2006/tcp6:2006",
		"portal://0123456789abcdef0123456789abcdef@host/sctp:2000", "portal://0123456789abcdef0123456789abcdef@192.0.2.1/tcp6:2006", "portal://0123456789abcdef0123456789abcdef@[::1]/udp4:2000",
		"portal://0123456789abcdef0123456789abcdef@host/tcp:0", "portal://0123456789abcdef0123456789abcdef@host/tcp:65536", "portal://0123456789abcdef0123456789abcdef@host/tcp:+2000", "portal://0123456789abcdef0123456789abcdef@host/tcp:%32",
		"portal://0123456789abcdef0123456789abcdef@host/tcp:2000/../udp:2000", "portal://0123456789abcdef0123456789abcdef@host/%2e/tcp:2000", "portal://0123456789abcdef0123456789abcdef@/tcp:2000",
		"portal://key:password@host:2000", "portal://0123456789abcdef0123456789abcdef@host:2000#fragment", "portal://0123456789abcdef0123456789abcdef@host:2000?morph=",
		"portal://0123456789abcdef0123456789abcdef@host:2000?morph=2", "portal://0123456789abcdef0123456789abcdef@host:2000?rate=invalid", "portal://0123456789abcdef0123456789abcdef@host:2000?etar=-1",
		"portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@host:2000&up=", "portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@host:2000&mux=",
		"portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@*/tcp:2000", "portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@host/udp:2000&up=tcp",
		"portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@host/tcp:2000&down=mix", "portal://0123456789abcdef0123456789abcdef@host:2000?next=origin@host:2000%3Fmorph%3D1",
	} {
		t.Run(input, func(t *testing.T) {
			if _, err := ParsePortalURL(input); err == nil {
				t.Fatal("invalid v2 URL accepted")
			}
		})
	}
}

func TestNW3MapClearsDisabledCarrierAndMorph(t *testing.T) {
	portal := ParseTunnelURL("portal://0123456789abcdef0123456789abcdef@*/udp6:2017?morph=0")
	updates := TunnelToMap(portal)
	if valueOr(updates["tcp_port"].(*string), "") != "" || *updates["udp_port"].(*string) != "2017" || *updates["morph"].(*string) != "0" {
		t.Fatalf("incomplete updates: %#v", updates)
	}
	legacy := models.Tunnel{ListenPort: "2077", Network: stringPtr("udp")}
	if endpoint := EndpointFromTunnel(legacy); endpoint.TCPPort != "" || endpoint.UDPPort != "2077" {
		t.Fatalf("legacy entity lost its listener: %+v", endpoint)
	}
}
