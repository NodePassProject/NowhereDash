package nowhere

import (
	"NowhereDash/internal/models"
	"strings"
	"testing"
)

func TestNW3FirstQueryValueAndDefaults(t *testing.T) {
	raw := "portal://" + testSharedKey + "@*:2000?morph=0&morph=%GG&out=direct&out=%GG&unknown=%GG&%FF=x&log=%GG"
	portal, err := ParsePortalURL(raw)
	if err != nil || valueOr(portal.Morph, "") != "0" {
		t.Fatalf("first query semantics changed: %v", err)
	}
	for _, option := range []string{"morph=0", "rate=50", "etar=50", "out=egress", "out=proxy.example:1080", "dial4=auto"} {
		config := "portal://*:2000?" + option
		if MatchingPortalConfigURL("portal://"+testSharedKey+"@*:2000", &config) != "" {
			t.Errorf("stale option accepted: %s", option)
		}
	}
	command := "portal://" + testSharedKey + "@[2001:0db8::1]/udp:2000/tcp:2000?out=user:p%40ss@proxy.example:1080"
	config := "portal://[2001:db8::1]:2000?out=proxy.example:1080&morph=1&dial=auto"
	if MatchingPortalConfigURL(command, &config) != config {
		t.Fatal("canonical config rejected")
	}
}

func TestNW3FormRejectsLegacyRoutingAndInvalidSource(t *testing.T) {
	portal := ParseTunnelURL("portal://" + testSharedKey + "@*:2000")
	portal.Next = stringPtr("upstream@host:2000")
	if ValidatePortalTunnel(*portal) == nil {
		t.Fatal("legacy next accepted")
	}
	portal.Next = nil
	portal.Socks = stringPtr("proxy.example:1080")
	if ValidatePortalTunnel(*portal) == nil {
		t.Fatal("legacy SOCKS silently ignored")
	}
	portal.Socks = nil
	for _, host := range []string{"bad%host", "bad\thost", "bad\nhost", "[broken", "broken]", "bad<host"} {
		entry := models.Tunnel{Type: models.TunnelTypePortal, SharedKey: stringPtr(testSharedKey), ListenHost: host, ListenPort: "2000"}
		if ValidatePortalTunnel(entry) == nil {
			t.Errorf("invalid host accepted: %q", host)
		}
	}
	portal.Out = stringPtr("proxy&rate=50:1080")
	if ValidatePortalTunnel(*portal) == nil {
		t.Fatal("SOCKS query injection accepted")
	}
}

func TestNW3NewFieldsPersistInMapAndDetails(t *testing.T) {
	portal := ParseTunnelURL("portal://" + testSharedKey + "@*:2000?out=direct&dial4=127.0.0.1&dial6=::1")
	updates := TunnelToMap(portal)
	if valueOr(updates["out"].(*string), "") != "direct" || valueOr(updates["dial4"].(*string), "") != "127.0.0.1" || valueOr(updates["dial6"].(*string), "") != "::1" || updates["dial"] != (*string)(nil) {
		t.Fatal("source policy missing from reconciliation")
	}
	config := TunnelConfigFromTunnel(portal)
	raw := config.BuildTunnelConfigURL()
	if !strings.Contains(raw, "dial4=127.0.0.1") || strings.Contains(raw, "&dial=") {
		t.Fatalf("details changed dial policy: %s", raw)
	}
}
