package sse

import (
	"testing"
	"time"

	"NowhereDash/internal/models"
)

func TestTelemetryCountersDoNotDependOnLogsOrSnapshotCadence(t *testing.T) {
	database := openSSETestDB(t)
	if err := database.AutoMigrate(&models.EndpointTrafficCursor{}); err != nil {
		t.Fatal(err)
	}
	ep := models.Endpoint{Name: "ipc", URL: "http://fixture", APIKey: "fixture"}
	if err := database.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	service := testSSEService(database)
	service.disableLogStore = true
	start := time.Now()
	for _, sample := range []struct {
		typeName string
		seconds  int
		rx, tx   int64
	}{
		{"initial", 0, 100, 200},
		{"update", 5, 400, 800},
		// Slow SSE subscribers can receive coalesced state updates.
		{"update", 25, 1400, 2800},
		{"log", 26, 999999, 999999},
		// A reconnect replays current cumulative state, not new traffic.
		{"initial", 27, 1400, 2800},
		{"update", 26, 1000, 2000}, // stale state must not rewind the cursor
		{"update", 30, 0, 0},       // explicit controller counter reset
		{"update", 35, 70, 140},
	} {
		event := portalEvent(sample.typeName, ep.ID, "ipc-portal", "portal://key@*:2000?log=none")
		event.TimeStamp = start.Add(time.Duration(sample.seconds) * time.Second)
		event.Instance.TCPRx, event.Instance.TCPTx = sample.rx, sample.tx
		event.Instance.UDPRx, event.Instance.UDPTx = sample.rx, sample.tx
		service.ProcessEvent(event)
	}
	if err := database.First(&ep, ep.ID).Error; err != nil {
		t.Fatal(err)
	}
	want := int64(2 * (1400 + 2800 + 70 + 140))
	if ep.TrafficTotal != want || ep.TrafficUsed != want {
		t.Fatalf("traffic with log disabled/coalescing/reconnect/reset = total %d used %d, want %d", ep.TrafficTotal, ep.TrafficUsed, want)
	}
}
