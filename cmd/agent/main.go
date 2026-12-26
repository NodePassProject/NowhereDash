package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"NowhereDash/internal/agent"
)

var Version = "dev"

func main() {
	config := flag.String("config", "/etc/nowhere-agent/config.json", "node configuration")
	state := flag.String("state", "/var/lib/nowhere-agent/tasks.json", "maintenance journal")
	prepare := flag.Bool("prepare-certificate", false, "obtain and deploy the configured Certbot certificate, then exit")
	version := flag.Bool("version", false, "show version")
	flag.Parse()
	if *version {
		log.Print(Version)
		return
	}
	c, err := agent.LoadConfig(*config)
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *prepare {
		ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
		defer cancel()
		_, err = agent.PrepareCertificate(ctx, c, false)
	} else {
		err = agent.Run(ctx, c, *state)
	}
	if err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}
