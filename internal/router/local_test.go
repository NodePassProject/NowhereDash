package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"NowhereDash/internal/models"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestLocalModeBlocksFleetMutationAndRegistration(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&models.Endpoint{}); err != nil {
		t.Fatal(err)
	}
	r := SetupRouter(db, nil, nil, nil, nil, "test")
	for _, item := range []struct{ method, path string }{
		{"POST", "/api/endpoints"}, {"POST", "/api/endpoints/register"}, {"POST", "/api/endpoints/registration-token"}, {"POST", "/api/data/import"}, {"POST", "/api/data/batch-import"}, {"DELETE", "/api/endpoints/1"}, {"GET", "/api/agent/connect"},
	} {
		response := httptest.NewRecorder()
		r.ServeHTTP(response, httptest.NewRequest(item.method, item.path, nil))
		if response.Code != http.StatusForbidden {
			t.Fatalf("%s %s: got %d", item.method, item.path, response.Code)
		}
	}
	response := httptest.NewRecorder()
	r.ServeHTTP(response, httptest.NewRequest("GET", "/api/management", nil))
	if response.Code != 200 {
		t.Fatalf("deployment discovery failed: %d", response.Code)
	}
}
