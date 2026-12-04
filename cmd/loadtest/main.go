// Command loadtest exercises the HTTP API using distinct development sessions and
// stable idempotency keys. All participation is performed through HTTP.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

type failedUser struct {
	UserID     string `json:"user_id"`
	HTTPStatus int    `json:"http_status,omitempty"`
	Error      string `json:"error"`
}

type counters struct {
	won, lost, pending, completed, firstSuccess             atomic.Int64
	attempts, retries, limited, serverErrors, networkErrors atomic.Int64
	inFlight, peak                                          atomic.Int64
}

func (c *counters) enter() {
	n := c.inFlight.Add(1)
	for old := c.peak.Load(); n > old; old = c.peak.Load() {
		if c.peak.CompareAndSwap(old, n) {
			break
		}
	}
}

// Honor server backpressure, then add jitter to avoid synchronized retry storms.
// Randomness here only schedules test traffic; it is unrelated to prize draws.
func retryDelay(header string, attempt int) time.Duration {
	delay := min(time.Duration(attempt+1)*100*time.Millisecond, time.Second)
	if seconds, err := strconv.Atoi(header); err == nil && seconds > 0 {
		delay = time.Duration(min(seconds, 30)) * time.Second
	} else if deadline, err := http.ParseTime(header); err == nil {
		delay = max(delay, min(time.Until(deadline), 30*time.Second))
	}
	return delay + time.Duration(rand.IntN(250))*time.Millisecond
}

func developmentSession(client *http.Client, base, user string) (*http.Cookie, error) {
	body, err := json.Marshal(map[string]string{"user_id": user})
	if err != nil {
		return nil, err
	}
	response, err := client.Post(base+"/api/auth/dev-login", "application/json", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("development login returned HTTP %d; enable AUTH_DEV_LOGIN only on a test server", response.StatusCode)
	}
	for _, cookie := range response.Cookies() {
		if cookie.Name == "shiguang_chatdraw_session" && cookie.Value != "" {
			return cookie, nil
		}
	}
	return nil, fmt.Errorf("development login did not return a session cookie")
}

func main() {
	base := flag.String("url", "http://127.0.0.1:28080", "server URL")
	campaign := flag.String("campaign", "", "published campaign UUID")
	mode := flag.String("mode", "instant", "campaign mode: instant or scheduled")
	total := flag.Int("requests", 1000, "number of distinct users")
	concurrency := flag.Int("concurrency", 64, "parallel workers")
	attempts := flag.Int("attempts", 10, "maximum HTTP attempts per user")
	prefix := flag.String("prefix", fmt.Sprintf("load-%d", time.Now().UnixNano()), "unique user prefix; retain this to safely resume")
	report := flag.String("report", "", "optional JSON report file including failed user IDs")
	flag.Parse()
	if *campaign == "" || (*mode != "instant" && *mode != "scheduled") || *total < 1 || *total > 1_000_000 || *concurrency < 1 || *concurrency > 10000 || *attempts < 1 || *attempts > 100 || !regexp.MustCompile(`^[a-zA-Z0-9_-]{1,57}$`).MatchString(*prefix) {
		fmt.Fprintln(os.Stderr, "provide -campaign; requests 1..1000000, concurrency 1..10000, attempts 1..100, prefix 1..57 letters, digits, underscores or hyphens")
		os.Exit(2)
	}
	endpoint := "/draw"
	if *mode == "scheduled" {
		endpoint = "/entries"
	}
	transport := &http.Transport{MaxIdleConns: *concurrency, MaxIdleConnsPerHost: *concurrency, MaxConnsPerHost: *concurrency, ResponseHeaderTimeout: 15 * time.Second}
	client := &http.Client{Transport: transport, Timeout: 20 * time.Second}
	defer transport.CloseIdleConnections()
	var stats counters
	latencies := make([]time.Duration, *total)
	failures := make([]*failedUser, *total)
	work := make(chan int)
	var wg sync.WaitGroup
	started := time.Now()
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				fmt.Fprintf(os.Stderr, "progress completed=%d/%d successful=%d retries=%d HTTP503or429=%d peak_http_in_flight=%d\n", stats.completed.Load(), *total, stats.won.Load()+stats.lost.Load()+stats.pending.Load(), stats.retries.Load(), stats.limited.Load(), stats.peak.Load())
			}
		}
	}()
	for range *concurrency {
		wg.Go(func() {
			for i := range work {
				user := fmt.Sprintf("%s-%d", *prefix, i)
				begin := time.Now()
				success := false
				last := failedUser{UserID: user, Error: "no confirmed result"}
				cookie, loginErr := developmentSession(client, *base, user)
				if loginErr != nil {
					failures[i] = &failedUser{UserID: user, Error: loginErr.Error()}
					latencies[i] = time.Since(begin)
					stats.completed.Add(1)
					continue
				}
				for attempt := 0; attempt < *attempts; attempt++ {
					if attempt > 0 {
						stats.retries.Add(1)
					}
					req, err := http.NewRequest("POST", *base+"/api/v1/campaigns/"+*campaign+endpoint, nil)
					if err != nil {
						last.Error = err.Error()
						break
					}
					req.AddCookie(cookie)
					req.Header.Set("Idempotency-Key", "load-draw-1")
					stats.attempts.Add(1)
					stats.enter()
					resp, err := client.Do(req)
					if err != nil {
						stats.inFlight.Add(-1)
						stats.networkErrors.Add(1)
						last.Error = err.Error()
						last.HTTPStatus = 0
						if attempt+1 < *attempts {
							time.Sleep(retryDelay("", attempt))
							continue
						}
						break
					}
					body, readErr := io.ReadAll(io.LimitReader(resp.Body, 65536))
					resp.Body.Close()
					stats.inFlight.Add(-1)
					last.HTTPStatus = resp.StatusCode
					if readErr != nil {
						stats.networkErrors.Add(1)
						last.Error = readErr.Error()
					} else {
						last.Error = string(body)
					}
					if resp.StatusCode == 503 || resp.StatusCode == 429 {
						stats.limited.Add(1)
					} else if resp.StatusCode >= 500 {
						stats.serverErrors.Add(1)
					}
					if readErr != nil || resp.StatusCode == 429 || resp.StatusCode >= 500 {
						if attempt+1 < *attempts {
							time.Sleep(retryDelay(resp.Header.Get("Retry-After"), attempt))
							continue
						}
						break
					}
					if resp.StatusCode != 200 {
						break
					}
					var result struct {
						Status string `json:"status"`
					}
					if err = json.Unmarshal(body, &result); err != nil {
						last.Error = err.Error()
						break
					}
					switch result.Status {
					case "won":
						stats.won.Add(1)
						success = true
					case "lost":
						stats.lost.Add(1)
						success = true
					case "pending":
						stats.pending.Add(1)
						success = true
					}
					if success && attempt == 0 {
						stats.firstSuccess.Add(1)
					}
					break
				}
				latencies[i] = time.Since(begin)
				if !success {
					failures[i] = &last
				}
				stats.completed.Add(1)
			}
		})
	}
	for i := range *total {
		work <- i
	}
	close(work)
	wg.Wait()
	close(done)
	elapsed := time.Since(started)
	failed := make([]failedUser, 0)
	for _, entry := range failures {
		if entry != nil {
			failed = append(failed, *entry)
		}
	}
	sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
	percentile := func(p float64) string {
		return latencies[int(float64(len(latencies)-1)*p)].Round(time.Microsecond).String()
	}
	successful := stats.won.Load() + stats.lost.Load() + stats.pending.Load()
	out := map[string]any{
		"campaign_id": *campaign, "url": *base, "prefix": *prefix, "mode": *mode, "requests": *total, "concurrency": *concurrency,
		"peak_http_in_flight": stats.peak.Load(), "successful": successful, "first_attempt_successes": stats.firstSuccess.Load(),
		"winners": stats.won.Load(), "misses": stats.lost.Load(), "pending": stats.pending.Load(), "failures": len(failed),
		"http_attempts": stats.attempts.Load(), "retries": stats.retries.Load(), "http_503_or_429": stats.limited.Load(), "http_other_5xx": stats.serverErrors.Load(), "network_errors": stats.networkErrors.Load(),
		"elapsed": elapsed.String(), "successful_requests_per_second": float64(successful) / elapsed.Seconds(), "p50": percentile(.50), "p95": percentile(.95), "p99": percentile(.99),
	}
	if *report != "" {
		full := make(map[string]any, len(out)+1)
		for k, v := range out {
			full[k] = v
		}
		full["failed_users"] = failed
		data, err := json.MarshalIndent(full, "", "  ")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		if err = os.WriteFile(*report, data, 0600); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(out)
	if len(failed) > 0 {
		os.Exit(1)
	}
}
