package agent

import (
	"context"
	"time"
)

// runRenewalScheduler does not depend on the control-channel lifecycle. The
// caller owns mutual exclusion and advances its deadline after work completes.
func runRenewalScheduler(ctx context.Context, ticks <-chan time.Time, due func(time.Time) bool, start func()) {
	check := func(now time.Time) {
		if ctx.Err() == nil && due(now) {
			start()
		}
	}
	check(time.Now())
	for {
		select {
		case <-ctx.Done():
			return
		case now, ok := <-ticks:
			if !ok {
				return
			}
			check(now)
		}
	}
}
