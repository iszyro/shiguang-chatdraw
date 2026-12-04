-- Initial schema for Shiguang ChatDraw. Applied once by the migration runner.
-- This baseline targets an empty database; subsequent changes get new migrations.

-- Identity and authentication.
CREATE TABLE auth_users (
    id uuid PRIMARY KEY,
    provider text NOT NULL CHECK (provider IN ('wechat', 'development')),
    provider_app_id varchar(128) NOT NULL,
    provider_subject varchar(128) NOT NULL,
    display_name varchar(128) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_app_id, provider_subject)
);

CREATE TABLE auth_sessions (
    token_hash char(64) PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
CREATE INDEX auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE oauth_states (
    token_hash char(64) PRIMARY KEY,
    return_to text NOT NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX oauth_states_expiry ON oauth_states(expires_at);

-- Immutable published rules and settlement retry metadata.
CREATE TABLE campaigns (
    id uuid PRIMARY KEY,
    state text NOT NULL CHECK (state IN ('draft', 'active', 'paused', 'completed')),
    mode text NOT NULL CHECK (mode IN ('instant', 'scheduled')),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
    draw_at timestamptz,
    config jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    settlement_failures integer NOT NULL DEFAULT 0 CHECK (settlement_failures >= 0),
    settlement_retry_at timestamptz,
    settlement_last_error text
);

CREATE INDEX campaigns_due ON campaigns(draw_at)
    WHERE mode = 'scheduled' AND state IN ('active', 'paused');

-- Inventory is split into 64 buckets to avoid a single hot prize row.
CREATE TABLE inventory (
    campaign_id uuid NOT NULL REFERENCES campaigns(id),
    prize_id uuid NOT NULL,
    bucket smallint NOT NULL CHECK (bucket >= 0 AND bucket < 64),
    remaining bigint NOT NULL CHECK (remaining >= 0),
    PRIMARY KEY (prize_id, bucket)
);

CREATE INDEX inventory_campaign ON inventory(campaign_id);

CREATE TABLE participation_quotas (
    campaign_id uuid NOT NULL REFERENCES campaigns(id),
    user_id varchar(128) NOT NULL,
    used integer NOT NULL CHECK (used > 0),
    PRIMARY KEY (campaign_id, user_id)
);

-- Results and idempotency are committed together with quota and stock changes.
CREATE TABLE records (
    id uuid PRIMARY KEY,
    campaign_id uuid NOT NULL REFERENCES campaigns(id),
    user_id varchar(128) NOT NULL,
    idempotency_key varchar(128) NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'won', 'lost')),
    prize_id uuid,
    prize_name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    claimed_at timestamptz,
    UNIQUE (campaign_id, user_id, idempotency_key),
    CHECK ((status = 'won') = (prize_id IS NOT NULL)),
    CHECK ((status = 'pending') = (decided_at IS NULL)),
    CHECK (claimed_at IS NULL OR status = 'won')
);

CREATE INDEX records_campaign_created ON records(campaign_id, created_at DESC, id DESC);
CREATE INDEX records_user_created ON records(user_id, created_at DESC, id DESC);
CREATE INDEX records_created ON records(created_at DESC, id DESC);
CREATE INDEX records_pending ON records(campaign_id, id) WHERE status = 'pending';

CREATE TABLE audit_logs (
    id bigserial PRIMARY KEY,
    actor text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
