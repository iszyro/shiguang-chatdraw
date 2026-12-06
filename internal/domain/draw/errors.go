package draw

import "errors"

var (
	ErrNotFound = errors.New("not_found")
	ErrInvalid  = errors.New("invalid_input")
	ErrState    = errors.New("invalid_state")
	ErrConflict = errors.New("record_changed")
	ErrClosed   = errors.New("campaign_closed")
	ErrLimit    = errors.New("participation_limit")
	ErrBusy     = errors.New("inventory_busy")
)
