package nowhere

import (
	"net/url"
	"testing"

	"NowhereDash/internal/models"
)

func TestLegacyEventLogMigration(t *testing.T) {
	for _, raw := range []string{
		"portal://key@*:2000?log=event",
		"portal://key@*/udp6:2000?%6Cog=%65vent&log=debug",
	} {
		tunnel, err := ParsePortalURL(raw)
		if err != nil || tunnel.LogLevel != models.LogLevelInfo {
			t.Fatalf("legacy log import = %+v, %v", tunnel, err)
		}
		portal, _ := url.Parse(BuildTunnelURLs(*tunnel))
		tunnel.LogLevel = "event" // An existing DB row may still carry the old level.
		vectorURL, err := BuildVectorURL(*tunnel, "example.com", "127.0.0.1:1080")
		vector, _ := url.Parse(vectorURL)
		if err != nil || portal.Query().Get("log") != "info" || vector.Query().Get("log") != "info" {
			t.Fatalf("legacy EVENT escaped migration: %s, %s, %v", portal, vectorURL, err)
		}
	}
	for _, level := range []models.LogLevel{"none", "debug", "info", "warn", "error"} {
		tunnel, err := ParsePortalURL("portal://key@*:2000?log=" + string(level))
		if err != nil || tunnel.LogLevel != level {
			t.Fatalf("supported log level changed: %s, %v", level, err)
		}
	}
	if _, err := ParsePortalURL("portal://key@*:2000?log=invalid"); err == nil {
		t.Fatal("invalid log level accepted")
	}
}
