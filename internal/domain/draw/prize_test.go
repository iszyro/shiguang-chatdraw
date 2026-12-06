package draw

import (
	"errors"
	"strings"
	"testing"
)

func TestPrizeImageURL(t *testing.T) {
	for _, tc := range []struct {
		url   string
		valid bool
	}{
		{"", true},
		{"https://example.com/gift.jpg?size=large&v=1", true},
		{"http://example.com/礼物.png", true},
		{"/gift.jpg", false},
		{"javascript:alert(1)", false},
		{"data:image/png;base64,abc", false},
		{"https://", false},
		{"https://example.com/a b.png", false},
		{"https://user:pass@example.com/gift.jpg", false},
		{"https://example.com/%zz", false},
		{"https://example.com/" + strings.Repeat("a", 2048), false},
	} {
		t.Run(tc.url, func(t *testing.T) {
			p := validCampaign().Prizes[0]
			p.ImageURL = tc.url
			err := p.Validate()
			if tc.valid && err != nil {
				t.Fatal(err)
			}
			if !tc.valid && !errors.Is(err, ErrInvalid) {
				t.Fatalf("expected invalid image URL, got %v", err)
			}
		})
	}
}

func TestClaimValueValidation(t *testing.T) {
	p := Prize{ClaimFields: []ClaimField{{ID: "email", Label: "邮箱", Type: "email", Required: true}, {ID: "address", Label: "地址", Type: "address"}}}
	for _, v := range []map[string]string{nil, {"email": "invalid"}, {"email": "a@example.com", "address.recipient": "张三"}, {"email": "a@example.com", "unknown": "value"}} {
		if e := p.ValidateClaimValues(v); e == nil {
			t.Fatalf("accepted invalid values: %+v", v)
		}
	}
	if e := p.ValidateClaimValues(map[string]string{"email": "a@example.com"}); e != nil {
		t.Fatal(e)
	}
	p.ClaimFields = append(p.ClaimFields, p.ClaimFields[0])
	if e := p.ValidateClaimConfig(); e == nil {
		t.Fatal("duplicate IDs accepted")
	}
}
