package h5

import (
	"errors"
	"strings"
	"testing"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

func campaign() draw.Campaign {
	return draw.Campaign{ID: "7fcac750-4ade-4184-8700-cc4608e0f444", Name: `礼物 <script>alert(1)</script>`, Description: `</script><script>alert(2)</script>`, TemplateHTML: DefaultTemplate, State: draw.Active, Mode: draw.Instant,
		StartsAt: time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC), EndsAt: time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC), PerUserLimit: 2, MissWeight: 70, Prizes: []draw.Prize{{ID: "p1", Name: "礼盒", Stock: 10, Weight: 30, ImageURL: "https://example.com/gift.png"}}}
}
func TestDefaultPageContainsStaticContentAndSafeBootstrap(t *testing.T) {
	c := campaign()
	html, err := Render(c, Options{})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"礼物 &lt;script&gt;", "礼盒", "https://example.com/gift.png", "中奖概率 30.00%", "2026-12-04 09:00 北京时间", `data-inventory="p1"`, `/h5/v1/sdk.js`, `/h5/v1/default.js`, `"preview":false`} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %s", want)
		}
	}
	if strings.Contains(html, `<script>alert(`) || strings.Contains(html, `"template_html"`) || strings.Contains(html, "{{") {
		t.Fatal("unescaped input, source template, or unresolved placeholder")
	}
	// SDK must precede user scripts, so even inline code can use ChatDraw.
	if strings.Index(html, "/h5/v1/sdk.js") > strings.Index(html, "/h5/v1/default.js") {
		t.Fatal("SDK loaded too late")
	}
}
func TestTemplateErrorsAreInvalidInput(t *testing.T) {
	for _, source := range []string{"", "{{", "<head></head><body>{{.Campaign.Missing}}</body>", "<h1>missing document</h1>", strings.Repeat("x", MaxTemplateBytes+1)} {
		c := campaign()
		c.TemplateHTML = source
		if _, err := Render(c, Options{}); !errors.Is(err, draw.ErrInvalid) {
			t.Fatalf("accepted invalid source: %v", err)
		}
	}
	c := campaign()
	c.TemplateHTML = `<head></head><body>{{range .Campaign.Prizes}}{{range $.Campaign.Prizes}}{{range $.Campaign.Prizes}}{{range $.Campaign.Prizes}}{{.Name}}{{end}}{{end}}{{end}}{{end}}</body>`
	c.Prizes = make([]draw.Prize, 50)
	for i := range c.Prizes {
		c.Prizes[i].Name = strings.Repeat("x", 200)
	}
	if _, err := Render(c, Options{}); !errors.Is(err, draw.ErrInvalid) {
		t.Fatal("unbounded rendered output", err)
	}
}
func TestScheduledPreviewUsesSameStaticRenderer(t *testing.T) {
	c := campaign()
	c.Mode = draw.Scheduled
	c.DrawAt = &c.EndsAt
	html, err := Render(c, Options{Preview: true, Phase: "active", Result: "lost"})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"中奖名额 10 位", `"preview":true`, `connect-src 'none'`, `"phase":"active"`, `"result":"lost"`} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %s", want)
		}
	}
}

func TestSDKReferenceIsExplicitInTemplate(t *testing.T) {
	for _, preview := range []bool{false, true} {
		for _, explicit := range []bool{false, true} {
			c := campaign()
			sdk := ""
			if explicit {
				sdk = `<script src="/h5/v1/sdk.js"></script>`
			}
			c.TemplateHTML = `<!doctype html><html><head>` + sdk + `</head><body>静态内容</body></html>`
			html, err := Render(c, Options{Preview: preview})
			if err != nil {
				t.Fatal(err)
			}
			want := 0
			if explicit {
				want = 1
			}
			if count := strings.Count(html, `src="/h5/v1/sdk.js"`); count != want {
				t.Fatalf("preview=%v explicit=%v: SDK count %d, want %d", preview, explicit, count, want)
			}
			bootstrap := strings.Index(html, `id="chatdraw-bootstrap"`)
			if bootstrap < 0 {
				t.Fatal("missing campaign data")
			}
			if explicit && bootstrap > strings.Index(html, `src="/h5/v1/sdk.js"`) {
				t.Fatal("campaign data must precede the explicit SDK script")
			}
		}
	}
}
