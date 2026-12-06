package draw

import "time"

type Delivery struct {
	Carrier        string `json:"carrier,omitempty"`
	TrackingNumber string `json:"tracking_number,omitempty"`
	Content        string `json:"content,omitempty"`
}

type FulfillmentEvent struct {
	Action   string    `json:"action"`
	Actor    string    `json:"actor"`
	At       time.Time `json:"at"`
	Reason   string    `json:"reason,omitempty"`
	Delivery *Delivery `json:"delivery,omitempty"`
}

type Fulfillment struct {
	Revision     int64              `json:"revision"`
	Values       map[string]string  `json:"values,omitempty"`
	SubmittedAt  *time.Time         `json:"submitted_at,omitempty"`
	ReturnReason string             `json:"return_reason,omitempty"`
	Delivery     Delivery           `json:"delivery"`
	History      []FulfillmentEvent `json:"history,omitempty"`
}
