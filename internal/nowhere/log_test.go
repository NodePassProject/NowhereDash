package nowhere

import (
	"NowhereDash/internal/models"
	"net/url"
	"testing"
)

func TestNW3RemovedLogOptionIsIgnored(t *testing.T) {
	for _, option := range []string{"log=event", "log=none", "log=INFO", "log=%GG"} {
		portal, err := ParsePortalURL("portal://" + testSharedKey + "@*:2000?" + option)
		if err != nil || portal.LogLevel != models.LogLevelInfo {
			t.Fatalf("removed option changed configuration: %s, %v", option, err)
		}
		parsed, _ := url.Parse(BuildTunnelURLs(*portal))
		if parsed.Query().Has("log") {
			t.Fatal("removed log option exported")
		}
	}
}
