package nowhere

import (
	"strings"
	"testing"
)

func TestEgressCurrentGrammarRoundTrip(t *testing.T) {
	key := "0123456789abcdef0123456789abcdef"
	for _, carrier := range []string{"tcp", "udp"} {
		config := EgressConfig{PortalHost: "2001:db8::1", PortalPort: "2000", Carrier: carrier, Family: "6", SharedKey: key, Morph: "1", Grade: "core", Cipher: "aes", Pin: strings.Repeat("a", 64), SNI: "portal.example.com", Dial4: "auto", Dial6: "::1", Rate: 12, Etar: 34}
		raw, err := BuildEgressURL(config)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(raw, "/"+carrier+"6:2000") {
			t.Fatal(raw)
		}
		parsed, err := ParseEgressURL(raw)
		if err != nil {
			t.Fatal(err)
		}
		if parsed != config {
			t.Fatalf("roundtrip differs: %+v", parsed)
		}
	}
	shorthand, err := ParseEgressURL("egress://" + key + "@portal.example.com:2000")
	if err != nil || shorthand.Carrier != "udp" {
		t.Fatal("Egress shorthand must be QUIC", err)
	}
}
func TestEgressRejectsPortalLegacyAndInvalidParameters(t *testing.T) {
	base := EgressConfig{PortalHost: "portal.example.com", PortalPort: "2000", Carrier: "udp", SharedKey: "0123456789abcdef0123456789abcdef"}
	for _, mutate := range []func(*EgressConfig){
		func(c *EgressConfig) { c.Carrier = "mix" }, func(c *EgressConfig) { c.PortalHost = "*" }, func(c *EgressConfig) { c.PortalPort = "65536" },
		func(c *EgressConfig) { c.SharedKey = "short" }, func(c *EgressConfig) { c.Dial = "auto"; c.Dial4 = "auto" }, func(c *EgressConfig) { c.Dial6 = "::ffff:127.0.0.1" },
		func(c *EgressConfig) { c.Pin = strings.Repeat("A", 64) }, func(c *EgressConfig) { c.Rate = -1 }, func(c *EgressConfig) { c.Etar = 2147483648 }, func(c *EgressConfig) { c.SNI = "https://example.com" },
	} {
		c := base
		mutate(&c)
		if _, err := BuildEgressURL(c); err == nil {
			t.Fatalf("accepted invalid Egress config: %+v", c)
		}
	}
	for _, suffix := range []string{"?tls=2", "?crt=/cert.pem", "?out=egress", "?in=127.0.0.1:1080", "?next=host:1", "?morph=0&morph=1", "/udp:2000"} {
		raw := "egress://" + base.SharedKey + "@portal.example.com/tcp:2000" + suffix
		if _, err := ParseEgressURL(raw); err == nil {
			t.Fatal("accepted invalid Egress URL", suffix)
		}
	}
}
