// Phase 0 spike: prove (or disprove) that a Go Socket.IO v4 client can complete
// the handshake against Landfall's real /realtime gateway, join the namespace,
// subscribe to an incident, and receive a pushed incident.event.
//
// Throwaway code. Not part of the CLI rewrite itself — see
// specs/20260822-golang-cli-rewrite/inventory.md section C.4 / phase 0.
package main

import (
	"fmt"
	"os"
	"time"

	"github.com/zishang520/engine.io-client-go/transports"
	engineTypes "github.com/zishang520/engine.io/v2/types"
	"github.com/zishang520/socket.io-client-go/socket"
)

func main() {
	baseURL := os.Getenv("LANDFALL_API")
	token := os.Getenv("LANDFALL_TOKEN")
	slug := os.Getenv("LANDFALL_SLUG")
	incidentID := os.Getenv("LANDFALL_INCIDENT_ID")

	if baseURL == "" || token == "" || slug == "" {
		fmt.Println("FAIL: set LANDFALL_API, LANDFALL_TOKEN, LANDFALL_SLUG (and optionally LANDFALL_INCIDENT_ID)")
		os.Exit(1)
	}

	opts := socket.DefaultOptions()
	opts.SetTransports(engineTypes.NewSet(transports.WebSocket))
	opts.SetAuth(map[string]any{
		"token": token,
		"slug":  slug,
	})

	manager := socket.NewManager(baseURL, opts)

	connected := make(chan bool, 1)
	connectErr := make(chan string, 1)
	gotEvent := make(chan any, 1)

	manager.On("error", func(errs ...any) {
		fmt.Printf("[manager error] %+v\n", errs)
	})

	io := manager.Socket("/realtime", opts)

	io.On("connect", func(args ...any) {
		fmt.Printf("[connect] socket id=%v\n", io.Id())
		connected <- true
	})

	io.On("connect_error", func(args ...any) {
		fmt.Printf("[connect_error] %+v\n", args)
		select {
		case connectErr <- fmt.Sprintf("%+v", args):
		default:
		}
	})

	io.On("disconnect", func(args ...any) {
		fmt.Printf("[disconnect] %+v\n", args)
	})

	io.On("incident.event", func(args ...any) {
		fmt.Printf("[incident.event] %+v\n", args)
		select {
		case gotEvent <- args:
		default:
		}
	})

	io.OnAny(func(args ...any) {
		fmt.Printf("[any] %+v\n", args)
	})

	// --- Phase A: handshake + auth ---
	select {
	case <-connected:
		fmt.Println("RESULT connect: PASS")
	case msg := <-connectErr:
		fmt.Println("RESULT connect: FAIL —", msg)
		os.Exit(1)
	case <-time.After(15 * time.Second):
		fmt.Println("RESULT connect: FAIL — timed out after 15s, no connect/connect_error event")
		os.Exit(1)
	}

	// --- Phase B: subscribe + receive a pushed event (only if we have an incident) ---
	if incidentID == "" {
		fmt.Println("RESULT subscribe/receive: SKIPPED (no LANDFALL_INCIDENT_ID set)")
		fmt.Println("SPIKE DONE — handshake proven, receive path not exercised")
		os.Exit(0)
	}

	if err := io.Emit("incident.subscribe", map[string]any{"incidentId": incidentID}); err != nil {
		fmt.Println("RESULT subscribe emit: FAIL —", err)
		os.Exit(1)
	}
	fmt.Println("RESULT subscribe emit: PASS (sent, no ack expected)")

	fmt.Println("waiting up to 25s for a pushed incident.event (trigger one from another client)...")
	select {
	case ev := <-gotEvent:
		fmt.Printf("RESULT receive: PASS — %+v\n", ev)
	case <-time.After(25 * time.Second):
		fmt.Println("RESULT receive: INCONCLUSIVE — no event arrived in 25s (may just mean nothing happened on the incident; connect+subscribe alone already answers the core feasibility question)")
	}

	fmt.Println("SPIKE DONE")
}
