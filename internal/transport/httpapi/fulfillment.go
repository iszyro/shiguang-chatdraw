package httpapi

import (
	"net/http"
	"shiguang-chatdraw/internal/application"
)

func (a *API) fulfillmentUser(w http.ResponseWriter, r *http.Request) error {
	user, ok := a.userID(w, r)
	if !ok {
		return nil
	}
	var input struct {
		Values           map[string]string `json:"values"`
		ExpectedRevision *int64            `json:"expected_revision,omitempty"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	record, e := a.service.UpdateFulfillment(r.Context(), r.PathValue("id"), user, user, application.ClaimAction{Action: "submit", Values: input.Values, ExpectedRevision: input.ExpectedRevision})
	if e == nil {
		respond(w, 200, record)
	}
	return e
}
func (a *API) fulfillmentAdmin(w http.ResponseWriter, r *http.Request) error {
	var input application.ClaimAction
	if e := decode(w, r, &input); e != nil {
		return e
	}
	record, e := a.service.UpdateFulfillment(r.Context(), r.PathValue("id"), "", "admin", input)
	if e == nil {
		respond(w, 200, record)
	}
	return e
}
func (a *API) prizeInstructions(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		PrizeID      string `json:"prize_id"`
		Instructions string `json:"instructions"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e := a.service.UpdatePrizeInstructions(r.Context(), r.PathValue("id"), input.PrizeID, input.Instructions, "admin")
	if e == nil {
		respond(w, 200, map[string]bool{"ok": true})
	}
	return e
}

func (a *API) recordUser(w http.ResponseWriter, r *http.Request) error {
	user, ok := a.userID(w, r)
	if !ok {
		return nil
	}
	record, e := a.service.GetRecord(r.Context(), r.PathValue("id"), user)
	if e == nil {
		respond(w, 200, record)
	}
	return e
}
func (a *API) recordAdmin(w http.ResponseWriter, r *http.Request) error {
	record, e := a.service.GetRecord(r.Context(), r.PathValue("id"), "")
	if e == nil {
		respond(w, 200, record)
	}
	return e
}
