// The demo lab's shop (specs/20261003-040000-demo-lab): one small binary in three roles, so the lab
// has a real service graph over a real MySQL for the Landfall agents to read.
//
//	checkout  POST /checkout asks catalog for the price and writes an order; it checks the orders
//	          schema at start and in its liveness probe, the way plenty of real services do, so a
//	          migration that renames a column it reads turns into a crash loop
//	catalog   GET /products/{sku}
//	loadgen   a steady stream of checkouts, with a one-line summary every 10 s
//
// Configuration is environment only: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, TOTAL_COLUMN
// (the orders column checkout writes the amount to, total_cents by default), CATALOG_URL,
// CHECKOUT_URL, RATE (loadgen requests per second). When AWS_ENDPOINT_URL is set (cloudwatch.go) the
// logs and the load generator's counts also go to CloudWatch in MiniStack.
package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/go-sql-driver/mysql"
)

var log = slog.New(slog.NewJSONHandler(os.Stdout, nil))

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: shop checkout|catalog|loadgen")
		os.Exit(2)
	}
	setupCloudWatchLogs(os.Args[1])
	switch os.Args[1] {
	case "checkout":
		checkout()
	case "catalog":
		catalog()
	case "loadgen":
		loadgen()
	default:
		fmt.Fprintln(os.Stderr, "unknown role", os.Args[1])
		os.Exit(2)
	}
}

func openDB() *sql.DB {
	cfg := mysql.NewConfig()
	cfg.User = env("DB_USER", "shop")
	cfg.Passwd = os.Getenv("DB_PASSWORD")
	cfg.Net = "tcp"
	cfg.Addr = env("DB_HOST", "127.0.0.1") + ":" + env("DB_PORT", "3306")
	cfg.DBName = env("DB_NAME", "shop")
	cfg.Timeout = 5 * time.Second
	cfg.ReadTimeout = 10 * time.Second
	cfg.ParseTime = true
	cfg.TLSConfig = env("DB_TLS", "skip-verify")
	db, err := sql.Open("mysql", cfg.FormatDSN())
	if err != nil {
		log.Error("database config", "err", err)
		os.Exit(1)
	}
	db.SetMaxOpenConns(8)
	db.SetConnMaxLifetime(5 * time.Minute)
	deadline := time.Now().Add(90 * time.Second)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = db.PingContext(ctx)
		cancel()
		if err == nil {
			return db
		}
		if time.Now().After(deadline) {
			log.Error("database unreachable", "addr", cfg.Addr, "err", err)
			os.Exit(1)
		}
		time.Sleep(2 * time.Second)
	}
}

var safeColumn = regexp.MustCompile(`^[a-z_]{1,40}$`)

func totalColumn() string {
	c := env("TOTAL_COLUMN", "total_cents")
	if !safeColumn.MatchString(c) {
		log.Error("TOTAL_COLUMN is not a column name", "value", c)
		os.Exit(1)
	}
	return c
}

// schemaCheck reads zero rows of every orders column checkout uses.
func schemaCheck(ctx context.Context, db *sql.DB, col string) error {
	rows, err := db.QueryContext(ctx, "SELECT id, customer, sku, quantity, "+col+", status, created_at FROM orders LIMIT 0")
	if err != nil {
		return err
	}
	return rows.Close()
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func checkout() {
	db := openDB()
	col := totalColumn()
	if err := schemaCheck(context.Background(), db, col); err != nil {
		log.Error("schema check failed at start, refusing to serve", "table", "orders", "err", err)
		os.Exit(1)
	}
	catalogURL := env("CATALOG_URL", "http://catalog:8080")
	client := &http.Client{Timeout: 3 * time.Second}
	insert := "INSERT INTO orders (customer, sku, quantity, " + col + ", status) VALUES (?, ?, ?, ?, 'placed')"

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := schemaCheck(r.Context(), db, col); err != nil {
			log.Error("liveness: schema check failed", "err", err)
			writeJSON(w, 500, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if err := db.PingContext(r.Context()); err != nil {
			writeJSON(w, 503, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]string{"status": "ready"})
	})
	mux.HandleFunc("POST /checkout", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Customer string `json:"customer"`
			SKU      string `json:"sku"`
			Quantity int    `json:"quantity"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SKU == "" || req.Quantity < 1 {
			writeJSON(w, 400, map[string]string{"error": "customer, sku and quantity are required"})
			return
		}
		resp, err := client.Get(catalogURL + "/products/" + req.SKU)
		if err != nil {
			log.Error("checkout failed: catalog unreachable", "sku", req.SKU, "err", err)
			writeJSON(w, 502, map[string]string{"error": "catalog unreachable"})
			return
		}
		var product struct {
			PriceCents int `json:"priceCents"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&product)
		resp.Body.Close()
		if resp.StatusCode != 200 {
			writeJSON(w, 404, map[string]string{"error": "unknown sku"})
			return
		}
		res, err := db.ExecContext(r.Context(), insert, req.Customer, req.SKU, req.Quantity, product.PriceCents*req.Quantity)
		if err != nil {
			var me *mysql.MySQLError
			if errors.As(err, &me) {
				log.Error("checkout failed: order not written", "mysql_error", me.Number, "err", me.Message, "sku", req.SKU)
			} else {
				log.Error("checkout failed: order not written", "err", err, "sku", req.SKU)
			}
			writeJSON(w, 500, map[string]string{"error": "order not written"})
			return
		}
		id, _ := res.LastInsertId()
		writeJSON(w, 201, map[string]any{"orderId": id, "totalCents": product.PriceCents * req.Quantity})
	})
	serve("checkout", mux)
}

func catalog() {
	db := openDB()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if err := db.PingContext(r.Context()); err != nil {
			writeJSON(w, 503, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]string{"status": "ready"})
	})
	mux.HandleFunc("GET /products/{sku}", func(w http.ResponseWriter, r *http.Request) {
		var name string
		var price int
		err := db.QueryRowContext(r.Context(), "SELECT name, price_cents FROM products WHERE sku = ?", r.PathValue("sku")).Scan(&name, &price)
		if errors.Is(err, sql.ErrNoRows) {
			writeJSON(w, 404, map[string]string{"error": "unknown sku"})
			return
		}
		if err != nil {
			log.Error("catalog read failed", "err", err)
			writeJSON(w, 500, map[string]string{"error": "catalog read failed"})
			return
		}
		writeJSON(w, 200, map[string]any{"sku": r.PathValue("sku"), "name": name, "priceCents": price})
	})
	serve("catalog", mux)
}

func serve(role string, mux *http.ServeMux) {
	addr := ":" + env("PORT", "8080")
	log.Info("serving", "role", role, "addr", addr)
	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	if err := srv.ListenAndServe(); err != nil {
		log.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func loadgen() {
	target := env("CHECKOUT_URL", "http://checkout-api:8080") + "/checkout"
	rate, _ := strconv.ParseFloat(env("RATE", "4"), 64)
	if rate <= 0 {
		rate = 4
	}
	skus := []string{"mug-ceramic", "tee-navy", "cap-canvas", "socks-wool", "tote-bag"}
	customers := []string{"c-1001", "c-1002", "c-1003", "c-1004", "c-1005", "c-1006"}
	client := &http.Client{Timeout: 4 * time.Second}
	var ok, failed atomic.Int64
	cw := cloudwatchMetricsClient()
	go func() {
		for range time.Tick(10 * time.Second) {
			o, f := ok.Swap(0), failed.Swap(0)
			rate := 0.0
			if o+f > 0 {
				rate = float64(f) / float64(o+f) * 100
			}
			if cw != nil {
				publishCheckout(cw, o, f, rate)
			}
			if f > 0 {
				log.Warn("checkout summary", "ok", o, "failed", f, "errorRatePct", int(rate))
			} else {
				log.Info("checkout summary", "ok", o, "failed", f, "errorRatePct", 0)
			}
		}
	}()
	tick := time.NewTicker(time.Duration(float64(time.Second) / rate))
	for range tick.C {
		go func() {
			body, _ := json.Marshal(map[string]any{
				"customer": customers[rand.IntN(len(customers))],
				"sku":      skus[rand.IntN(len(skus))],
				"quantity": 1 + rand.IntN(3),
			})
			resp, err := client.Post(target, "application/json", bytes.NewReader(body))
			if err != nil {
				failed.Add(1)
				return
			}
			resp.Body.Close()
			if resp.StatusCode == 201 {
				ok.Add(1)
			} else {
				failed.Add(1)
			}
		}()
	}
}
