package agent

import (
	"context"
	"testing"
	"time"
)

func TestRenewalSchedulerStartupRetryAndCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ticks := make(chan time.Time)
	calls := make(chan time.Time, 4)
	done := make(chan struct{})
	var deadline time.Time
	go func() {
		defer close(done)
		runRenewalScheduler(ctx, ticks, func(now time.Time) bool { return !now.Before(deadline) }, func() { deadline = time.Now().Add(5 * time.Minute); calls <- deadline })
	}()
	var first time.Time
	select {
	case first = <-calls:
	case <-time.After(time.Second):
		t.Fatal("no startup certificate check")
	}
	ticks <- first.Add(-time.Minute)
	// A second deadline tick synchronizes with the previous callback, avoiding
	// sleeps while proving that the early check did not run.
	ticks <- first
	select {
	case <-calls:
	case <-time.After(time.Second):
		t.Fatal("no retry at deadline")
	}
	select {
	case <-calls:
		t.Fatal("checked before retry deadline")
	default:
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("scheduler survived cancellation")
	}
}
