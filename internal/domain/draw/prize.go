package draw

import (
	"fmt"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
)

type Prize struct {
	ID                string       `json:"id"`
	Name              string       `json:"name"`
	ImageURL          string       `json:"image_url,omitempty"`
	Weight            int64        `json:"weight"`
	Stock             int64        `json:"stock"`
	DeliveryMethod    string       `json:"delivery_method,omitempty"`
	ClaimFields       []ClaimField `json:"claim_fields,omitempty"`
	ClaimInstructions string       `json:"claim_instructions,omitempty"`
}

type ClaimField struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Type     string `json:"type"`
	Hint     string `json:"hint,omitempty"`
	Required bool   `json:"required"`
}

func (p Prize) Validate() error {
	if strings.TrimSpace(p.Name) == "" || len(p.Name) > 200 || p.Stock < 1 || p.Stock > 1_000_000_000 || p.Weight < 0 || p.Weight > 1_000_000_000 {
		return fmt.Errorf("%w: 奖项名称、库存或权重不合法", ErrInvalid)
	}
	if p.ImageURL != "" {
		u, err := url.Parse(p.ImageURL)
		if err != nil || len(p.ImageURL) > 2048 || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(p.ImageURL, " \t\r\n") {
			return fmt.Errorf("%w: 奖品首图 URL 须为有效的 HTTP 或 HTTPS 地址，且不超过 2048 字节", ErrInvalid)
		}
	}
	return p.ValidateClaimConfig()
}

func (p Prize) Method() string {
	if p.DeliveryMethod == "" {
		return "onsite"
	}
	return p.DeliveryMethod
}

var fieldID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
var phone = regexp.MustCompile(`^\+?[0-9][0-9 ()-]{4,29}$`)

func (p Prize) ValidateClaimConfig() error {
	invalid := func(message string) error { return fmt.Errorf("%w: %s", ErrInvalid, message) }
	switch p.Method() {
	case "shipping", "online", "onsite":
	default:
		return invalid("交付方式不合法")
	}
	if len(p.ClaimFields) > 20 || len(p.ClaimInstructions) > 4000 {
		return invalid("最多设置 20 个领奖字段，领奖说明不超过 4000 字节")
	}
	seen := map[string]bool{}
	for _, f := range p.ClaimFields {
		if !fieldID.MatchString(f.ID) || seen[f.ID] || strings.TrimSpace(f.Label) == "" || len(f.Label) > 200 || len(f.Hint) > 500 {
			return invalid("领奖字段标识、名称或提示不合法")
		}
		seen[f.ID] = true
		switch f.Type {
		case "text", "textarea", "phone", "email", "address":
		default:
			return invalid("领奖字段类型不合法")
		}
	}
	return nil
}

// An address uses three keys: <field ID>.recipient, .phone and .address.
func (p Prize) ValidateClaimValues(values map[string]string) error {
	allowed := map[string]bool{}
	for _, f := range p.ClaimFields {
		keys := []string{f.ID}
		if f.Type == "address" {
			keys = []string{f.ID + ".recipient", f.ID + ".phone", f.ID + ".address"}
		}
		anyValue := false
		for _, key := range keys {
			if strings.TrimSpace(values[key]) != "" {
				anyValue = true
			}
		}
		for _, key := range keys {
			allowed[key] = true
			v := strings.TrimSpace(values[key])
			invalid := func() error { return fmt.Errorf("%w: 请正确填写%s", ErrInvalid, f.Label) }
			if len(v) > 4000 || ((f.Required || (f.Type == "address" && anyValue)) && v == "") {
				return invalid()
			}
			if v == "" {
				continue
			}
			if (f.Type == "phone" || (f.Type == "address" && strings.HasSuffix(key, ".phone"))) && !phone.MatchString(v) {
				return invalid()
			}
			if f.Type == "email" {
				parsed, e := mail.ParseAddress(v)
				if e != nil || parsed.Address != v {
					return invalid()
				}
			}
		}
	}
	for k := range values {
		if !allowed[k] {
			return fmt.Errorf("%w: 包含未配置的领奖字段", ErrInvalid)
		}
	}
	return nil
}
