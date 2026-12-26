package nowhere

import "NowhereDash/internal/models"

// NormalizeLogLevel preserves legacy dashboard metadata. NW3 runtime URLs
// do not include a log level, and telemetry is independent of log storage.
func NormalizeLogLevel(level models.LogLevel) models.LogLevel {
	if level == "" || level == "event" {
		return models.LogLevelInfo
	}
	return level
}
