package main

import (
	"github.com/gin-gonic/gin"
	"net/http/httptest"
	"testing"
)

func TestSetupGuardAllowsDiscoveryAndBlocksOperationalAPIs(t *testing.T) {
	r := gin.New()
	r.Use(setupAPIGuard)
	for _, path := range []string{"/api/management", "/api/setup/status", "/api/setup/compliance", "/api/endpoints", "/api/management/extra", "/setup"} {
		r.GET(path, func(c *gin.Context) { c.JSON(200, gin.H{"mode": "fleet", "setupMode": true}) })
	}
	r.POST("/api/management", func(c *gin.Context) { c.Status(200) })
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{"GET", "/api/management", 200},
		{"GET", "/api/setup/status", 200},
		{"GET", "/api/setup/compliance", 200},
		{"GET", "/setup", 200},
		{"GET", "/api/endpoints", 503},
		{"GET", "/api/management/extra", 503},
		{"POST", "/api/management", 503},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
			if w.Code != tc.want {
				t.Fatalf("got %d, want %d: %s", w.Code, tc.want, w.Body.String())
			}
		})
	}
}
