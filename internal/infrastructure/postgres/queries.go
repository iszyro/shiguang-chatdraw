package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"shiguang-chatdraw/internal/application"
	"shiguang-chatdraw/internal/domain/draw"
)

const viewColumns = `c.config,c.state,c.created_at,
(SELECT count(*) FROM records r WHERE r.campaign_id=c.id),
(SELECT count(*) FROM records r WHERE r.campaign_id=c.id AND r.status='won'),
(SELECT COALESCE(sum(remaining),0)::bigint FROM inventory i WHERE i.campaign_id=c.id),
COALESCE((SELECT jsonb_object_agg(prize_id,n) FROM (SELECT prize_id,sum(remaining)::bigint n FROM inventory WHERE campaign_id=c.id GROUP BY prize_id) x),'{}'::jsonb),statement_timestamp()`

func scanView(row scanner) (application.CampaignView, error) {
	var v application.CampaignView
	var raw, inventory []byte
	var now time.Time
	err := row.Scan(&raw, &v.State, &v.CreatedAt, &v.Entries, &v.Winners, &v.Remaining, &inventory, &now)
	if err != nil {
		return v, err
	}
	state, created := v.State, v.CreatedAt
	if err = json.Unmarshal(raw, &v.Campaign); err != nil {
		return v, err
	}
	v.State, v.CreatedAt = state, created
	v.ServerTime = &now
	if err = json.Unmarshal(inventory, &v.Inventory); err != nil {
		return v, err
	}

	return v, nil
}
func (s *Store) GetCampaign(ctx context.Context, id string) (application.CampaignView, error) {
	v, err := scanView(s.Pool.QueryRow(ctx, "SELECT "+viewColumns+" FROM campaigns c WHERE c.id=$1", id))
	if errors.Is(err, pgx.ErrNoRows) {
		err = draw.ErrNotFound
	}
	return v, err
}

// phaseSQL mirrors Campaign.PhaseAt for server-side pagination and filtering.
const phaseSQL = `CASE WHEN c.state='draft' THEN 'draft' WHEN c.state='completed' THEN 'ended'
 WHEN c.ends_at<=statement_timestamp() THEN CASE WHEN c.mode='scheduled' THEN 'awaiting_draw' ELSE 'ended' END
 WHEN c.state='paused' THEN 'paused' WHEN c.starts_at>statement_timestamp() THEN 'upcoming' ELSE 'ongoing' END`

func (s *Store) Campaigns(ctx context.Context, f application.Filter) (application.Page[application.CampaignView], error) {
	out := application.Page[application.CampaignView]{Items: []application.CampaignView{}}
	where := ` FROM campaigns c WHERE ($1='' OR (CASE WHEN $1 IN ('draft','paused','upcoming','ongoing','awaiting_draw','ended') THEN (` + phaseSQL + `)=$1 ELSE c.state=$1 END)) AND ($2='' OR c.config->>'name' ILIKE '%'||$2||'%') AND (NOT $3::boolean OR c.state<>'draft')`
	if err := s.Pool.QueryRow(ctx, "SELECT count(*)"+where, f.Status, f.Search, f.PublicOnly).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.Pool.Query(ctx, "SELECT "+strings.Replace(viewColumns, "c.config,", "(c.config - 'template_html'),", 1)+where+" ORDER BY c.created_at DESC,c.id DESC LIMIT $4 OFFSET $5", f.Status, f.Search, f.PublicOnly, f.Limit, f.Offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		v, e := scanView(rows)
		if e != nil {
			return out, e
		}
		out.Items = append(out.Items, v)
	}
	return out, rows.Err()
}
func (s *Store) Records(ctx context.Context, f application.Filter, user string) (application.Page[draw.Record], error) {
	out := application.Page[draw.Record]{Items: []draw.Record{}}
	where := ` FROM records r JOIN campaigns c ON c.id=r.campaign_id WHERE ($1='' OR r.campaign_id::text=$1) AND ($2='' OR r.status=$2) AND ($3='' OR r.user_id=$3) AND ($4='' OR r.user_id ILIKE '%'||$4||'%' OR r.id::text=lower($4)) AND ($5='' OR (` + fulfillmentStatusSQL + `)=$5) AND ($6='' OR r.id::text=$6)`
	args := []any{f.CampaignID, f.Status, user, f.Search, f.FulfillmentStatus, f.RecordID}
	if err := s.Pool.QueryRow(ctx, "SELECT count(*)"+where, args...).Scan(&out.Total); err != nil {
		return out, err
	}
	args = append(args, f.Limit, f.Offset)
	rows, err := s.Pool.Query(ctx, "SELECT "+recordColumns+where+" ORDER BY r.created_at DESC,r.id DESC LIMIT $7 OFFSET $8", args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		r, e := scanRecord(rows)
		if e != nil {
			return out, e
		}
		out.Items = append(out.Items, r)
	}
	return out, rows.Err()
}
func (s *Store) Overview(ctx context.Context) (application.Overview, error) {
	out := application.Overview{Days: []application.Day{}}
	err := s.Pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM campaigns),
	(SELECT count(*) FROM campaigns WHERE state='active' AND starts_at<=now() AND ends_at>now()),
	count(*),count(*) FILTER(WHERE status='won'),count(*) FILTER(WHERE status='won' AND claimed_at IS NULL) FROM records`).Scan(&out.Campaigns, &out.Active, &out.Entries, &out.Winners, &out.Unclaimed)
	if err != nil {
		return out, err
	}
	rows, err := s.Pool.Query(ctx, `WITH days AS (SELECT generate_series((now() AT TIME ZONE 'Asia/Hong_Kong')::date-6,(now() AT TIME ZONE 'Asia/Hong_Kong')::date,interval '1 day')::date d),
	totals AS (SELECT (created_at AT TIME ZONE 'Asia/Hong_Kong')::date d,count(*) n,count(*) FILTER(WHERE status='won') w FROM records WHERE created_at>=(((now() AT TIME ZONE 'Asia/Hong_Kong')::date-6)::timestamp AT TIME ZONE 'Asia/Hong_Kong') GROUP BY 1)
	SELECT to_char(days.d,'YYYY-MM-DD'),COALESCE(n,0),COALESCE(w,0) FROM days LEFT JOIN totals ON days.d=totals.d ORDER BY days.d`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d application.Day
		if err = rows.Scan(&d.Date, &d.Entries, &d.Winners); err != nil {
			return out, err
		}
		out.Days = append(out.Days, d)
	}
	return out, rows.Err()
}
func (s *Store) Audits(ctx context.Context, f application.Filter) (application.Page[application.Audit], error) {
	out := application.Page[application.Audit]{Items: []application.Audit{}}
	if err := s.Pool.QueryRow(ctx, "SELECT count(*) FROM audit_logs").Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.Pool.Query(ctx, "SELECT id,actor,action,target,created_at FROM audit_logs ORDER BY id DESC LIMIT $1 OFFSET $2", f.Limit, f.Offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var a application.Audit
		if err = rows.Scan(&a.ID, &a.Actor, &a.Action, &a.Target, &a.CreatedAt); err != nil {
			return out, err
		}
		out.Items = append(out.Items, a)
	}
	return out, rows.Err()
}

// Keep this expression aligned with Record.RefreshFulfillmentStatus.
const fulfillmentStatusSQL = `CASE WHEN r.status<>'won' THEN '' WHEN r.claimed_at IS NOT NULL THEN 'completed'
 WHEN COALESCE(r.fulfillment->>'return_reason','')<>'' THEN 'needs_correction'
 WHEN r.fulfillment->>'submitted_at' IS NOT NULL THEN 'awaiting_delivery'
 WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(c.config->'prizes') p,
 jsonb_array_elements(COALESCE(p->'claim_fields','[]'::jsonb)) f WHERE p->>'id'=r.prize_id::text) THEN 'awaiting_submission'
 ELSE 'awaiting_delivery' END`
