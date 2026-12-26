package management

import (
	"fmt"
	"testing"

	"NowhereDash/internal/models"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestLocalBootstrapRetainsIdentityAndRejectsFleetDatabase(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&models.Endpoint{}); err != nil {
		t.Fatal(err)
	}
	c := Config{Mode: "local", URL: "http://127.0.0.1:10101", APIPath: "/api/v2", APIKey: "first-key"}
	id, err := Bootstrap(db, c)
	if err != nil || id == 0 {
		t.Fatalf("bootstrap: %d %v", id, err)
	}
	c.APIKey = "rotated-key"
	again, err := Bootstrap(db, c)
	if err != nil || again != id {
		t.Fatalf("repeated bootstrap changed endpoint identity: %d %v", again, err)
	}
	var ep models.Endpoint
	if err = db.First(&ep, id).Error; err != nil {
		t.Fatal(err)
	}
	if !ep.IsLocal || ep.ConnectionMode != "direct" || ep.APIKey != "rotated-key" {
		t.Fatal("bootstrap did not preserve the managed local endpoint")
	}
	remote := models.Endpoint{Name: "remote", URL: "https://remote.example.com", APIPath: "/api/v2", APIKey: "remote-key"}
	if err = db.Create(&remote).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = Bootstrap(db, c); err == nil {
		t.Fatal("silently repurposed a fleet database")
	}
	var count int64
	db.Model(&models.Endpoint{}).Count(&count)
	if count != 2 {
		t.Fatal("bootstrap deleted existing endpoint data")
	}
}

func TestLocalConfigurationAcceptsOnlyLoopback(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	t.Setenv("LOCAL_OPENCTRL_API_KEY", "local-secret")
	for _, raw := range []string{"http://remote.example.com:10101", "http://127.0.0.1:10101/path", "http://user@127.0.0.1:10101", "http://127.0.0.1:10101?proxy=remote"} {
		t.Setenv("LOCAL_OPENCTRL_URL", raw)
		if _, err := FromEnv(); err == nil {
			t.Fatalf("accepted nonlocal base URL: %s", raw)
		}
	}
	t.Setenv("LOCAL_OPENCTRL_URL", "http://127.0.0.1:10101")
	if _, err := FromEnv(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MANAGEMENT_MODE", "invalid")
	if _, err := FromEnv(); err == nil {
		t.Fatal("accepted invalid deployment mode")
	}
}
