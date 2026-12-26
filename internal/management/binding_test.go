package management

import (
	"NowhereDash/internal/models"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"testing"
)

func TestLocalOperationsAreBoundByServer(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&models.Endpoint{}); err != nil {
		t.Fatal(err)
	}
	ep := models.Endpoint{Name: "local", URL: "http://127.0.0.1:10101", APIPath: "/api/v2", APIKey: "secret", IsLocal: true, Status: models.EndpointStatusDisconnect}
	if err = db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	id, err := ResolveEndpoint(db, 0)
	if err != nil || id != ep.ID {
		t.Fatalf("automatic binding: %d %v", id, err)
	}
	if _, err = ResolveEndpoint(db, ep.ID+1); err == nil {
		t.Fatal("client selected another node in local mode")
	}
	if _, err = Bootstrap(db, Config{Mode: "local", URL: ep.URL, APIPath: ep.APIPath, APIKey: ep.APIKey}); err != nil {
		t.Fatal(err)
	}
	if err = db.First(&ep, ep.ID).Error; err != nil {
		t.Fatal(err)
	}
	if ep.Status != models.EndpointStatusOffline {
		t.Fatal("local service cannot recover from a persisted disconnection")
	}
	t.Setenv("MANAGEMENT_MODE", "fleet")
	if _, err = ResolveEndpoint(db, 0); err == nil {
		t.Fatal("fleet silently selected a node")
	}
}
