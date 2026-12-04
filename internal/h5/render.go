// Package h5 renders trusted administrator templates into immutable campaign pages.
package h5

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"html/template"
	"regexp"
	"strings"
	"time"

	"shiguang-chatdraw/internal/domain/draw"
)

//go:embed default.html
var DefaultTemplate string

const MaxTemplateBytes = 256 << 10
const MaxPageBytes = 2 << 20

// Options only changes the SDK's transport. Preview never calls live APIs.
type Options struct {
	Preview bool   `json:"preview"`
	Phase   string `json:"phase,omitempty"`
	Result  string `json:"result,omitempty"`
}

var headTag = regexp.MustCompile(`(?i)<head(?:\s[^>]*)?>`)
var bodyTag = regexp.MustCompile(`(?i)<body(?:\s[^>]*)?>`)

type limitedBuffer struct{ bytes.Buffer }

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if len(p) > MaxPageBytes-b.Len() {
		return 0, fmt.Errorf("页面超过 2 MiB")
	}
	return b.Buffer.Write(p)
}

func (b *limitedBuffer) WriteString(s string) (int, error) { return b.Write([]byte(s)) }

func Render(c draw.Campaign, opts Options) (string, error) {
	invalid := func(err any) (string, error) {
		return "", fmt.Errorf("%w: H5 模板生成失败：%v", draw.ErrInvalid, err)
	}
	if strings.TrimSpace(c.TemplateHTML) == "" {
		return invalid("请填写模板或点击填入默认模板")
	}
	if len(c.TemplateHTML) > MaxTemplateBytes {
		return invalid("模板不得超过 256 KiB")
	}
	t, err := template.New("campaign").Option("missingkey=error").Funcs(template.FuncMap{
		"date": func(t time.Time) string {
			return t.In(time.FixedZone("北京时间", 8*60*60)).Format("2006-01-02 15:04 MST")
		},
		"probability": func(weight int64) string {
			total := c.MissWeight
			for _, p := range c.Prizes {
				total += p.Weight
			}
			if total == 0 {
				return "0.00"
			}
			return fmt.Sprintf("%.2f", float64(weight)*100/float64(total))
		},
	}).Parse(c.TemplateHTML)
	if err != nil {
		return invalid(err)
	}
	c.TemplateHTML = ""
	var out limitedBuffer
	if err = t.Execute(&out, struct{ Campaign draw.Campaign }{c}); err != nil {
		return invalid(err)
	}
	html := out.String()
	loc := headTag.FindStringIndex(html)
	if loc == nil || !bodyTag.MatchString(html) {
		return invalid("需要包含 head 和 body 的完整 HTML")
	}
	boot, err := json.Marshal(struct {
		Campaign draw.Campaign `json:"campaign"`
		Options  Options       `json:"options"`
	}{c, opts})
	if err != nil {
		return invalid(err)
	}
	// encoding/json escapes <, > and & so campaign values cannot close this script.
	inject := `<script id="chatdraw-bootstrap" type="application/json">` + string(boot) + `</script>`
	if opts.Preview {
		inject = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'">` + inject
	}
	html = html[:loc[1]] + inject + html[loc[1]:]
	if len(html) > MaxPageBytes {
		return invalid("页面超过 2 MiB")
	}
	return html, nil
}
