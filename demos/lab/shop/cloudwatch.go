// CloudWatch publishing for the demo lab's observability pipeline (specs/20261010-lab-observability).
// Off unless AWS_ENDPOINT_URL is set, which only the lab's manifest does: the shop writes its logs
// to CloudWatch Logs (one group per role) and the load generator publishes checkout counts and the
// error rate as CloudWatch metrics, all into MiniStack. Nothing here can fail a request: a publish
// that errors is dropped and counted in the next stdout line.
package main

import (
	"context"
	"log/slog"
	"os"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatch"
	cwtypes "github.com/aws/aws-sdk-go-v2/service/cloudwatch/types"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs"
	logtypes "github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs/types"
)

func cloudwatchEnabled() bool { return os.Getenv("AWS_ENDPOINT_URL") != "" }

func awsConfig(ctx context.Context) (aws.Config, error) {
	return config.LoadDefaultConfig(ctx, config.WithRegion(env("AWS_REGION", "us-east-1")))
}

// cwLogHandler tees every record to stdout (as before) and to a CloudWatch Logs stream.
type cwLogHandler struct {
	slog.Handler
	sink *cwLogSink
}

func (h cwLogHandler) Handle(ctx context.Context, r slog.Record) error {
	// Render the record the way stdout does, so CloudWatch holds the same JSON line.
	buf := &lineBuffer{}
	_ = slog.NewJSONHandler(buf, nil).Handle(ctx, r)
	h.sink.add(string(buf.b), r.Time)
	return h.Handler.Handle(ctx, r)
}

func (h cwLogHandler) WithAttrs(a []slog.Attr) slog.Handler {
	return cwLogHandler{h.Handler.WithAttrs(a), h.sink}
}
func (h cwLogHandler) WithGroup(n string) slog.Handler {
	return cwLogHandler{h.Handler.WithGroup(n), h.sink}
}

type lineBuffer struct{ b []byte }

func (l *lineBuffer) Write(p []byte) (int, error) { l.b = append(l.b, p...); return len(p), nil }

type cwLogSink struct {
	mu     sync.Mutex
	events []logtypes.InputLogEvent
	client *cloudwatchlogs.Client
	group  string
	stream string
}

func (s *cwLogSink) add(msg string, t time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.events) >= 2000 { // a stuck endpoint must not grow memory without bound
		return
	}
	s.events = append(s.events, logtypes.InputLogEvent{Message: aws.String(msg), Timestamp: aws.Int64(t.UnixMilli())})
}

func (s *cwLogSink) flushLoop() {
	ctx := context.Background()
	// Both calls fail harmlessly when the group or stream already exists, the normal case.
	_, _ = s.client.CreateLogGroup(ctx, &cloudwatchlogs.CreateLogGroupInput{LogGroupName: &s.group})
	_, _ = s.client.CreateLogStream(ctx, &cloudwatchlogs.CreateLogStreamInput{LogGroupName: &s.group, LogStreamName: &s.stream})
	for range time.Tick(3 * time.Second) {
		s.mu.Lock()
		batch := s.events
		s.events = nil
		s.mu.Unlock()
		if len(batch) == 0 {
			continue
		}
		cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, err := s.client.PutLogEvents(cctx, &cloudwatchlogs.PutLogEventsInput{LogGroupName: &s.group, LogStreamName: &s.stream, LogEvents: batch})
		cancel()
		if err != nil {
			os.Stderr.WriteString("cloudwatch logs: " + err.Error() + "\n")
		}
	}
}

// setupCloudWatchLogs replaces the package logger with one that also writes to /lab/shop/<service>.
func setupCloudWatchLogs(role string) {
	if !cloudwatchEnabled() {
		return
	}
	cfg, err := awsConfig(context.Background())
	if err != nil {
		return
	}
	host, _ := os.Hostname()
	// The checkout role is the checkout-api service everywhere else (its Deployment, the alert, the
	// dashboard), so its log group is named for the service.
	service := role
	if role == "checkout" {
		service = "checkout-api"
	}
	sink := &cwLogSink{client: cloudwatchlogs.NewFromConfig(cfg), group: "/lab/shop/" + service, stream: host}
	go sink.flushLoop()
	log = slog.New(cwLogHandler{slog.NewJSONHandler(os.Stdout, nil), sink})
}

// publishCheckout sends one summary window's counts and error rate to CloudWatch (namespace Lab/Shop).
func publishCheckout(cw *cloudwatch.Client, ok, failed int64, ratePct float64) {
	dims := []cwtypes.Dimension{{Name: aws.String("Service"), Value: aws.String("checkout-api")}}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	m := func(name string, v float64, unit cwtypes.StandardUnit) cwtypes.MetricDatum {
		return cwtypes.MetricDatum{MetricName: aws.String(name), Value: aws.Float64(v), Unit: unit, Dimensions: dims, Timestamp: aws.Time(time.Now())}
	}
	_, err := cw.PutMetricData(ctx, &cloudwatch.PutMetricDataInput{Namespace: aws.String("Lab/Shop"), MetricData: []cwtypes.MetricDatum{
		m("CheckoutOk", float64(ok), cwtypes.StandardUnitCount),
		m("CheckoutFailed", float64(failed), cwtypes.StandardUnitCount),
		m("CheckoutErrorRate", ratePct, cwtypes.StandardUnitPercent),
	}})
	if err != nil {
		os.Stderr.WriteString("cloudwatch metrics: " + err.Error() + "\n")
	}
}

func cloudwatchMetricsClient() *cloudwatch.Client {
	if !cloudwatchEnabled() {
		return nil
	}
	cfg, err := awsConfig(context.Background())
	if err != nil {
		return nil
	}
	return cloudwatch.NewFromConfig(cfg)
}
