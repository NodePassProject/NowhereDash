package nowhere

import "NowhereDash/internal/models"

// NormalizeLogLevel migrates pre-2.1.1 configuration when it is submitted or
// exported. INFO is supported by both old and new runtimes; telemetry does not
// depend on the operational log level.
func NormalizeLogLevel(level models.LogLevel) models.LogLevel {
	if level == "" || level == "event" {
		return models.LogLevelInfo
	}
	return level
}
