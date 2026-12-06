CREATE TABLE design_providers (
    id text PRIMARY KEY CHECK (id IN ('openai', 'deepseek')),
    base_url text NOT NULL,
    models jsonb NOT NULL,
    default_model text NOT NULL,
    api_key text NOT NULL DEFAULT '',
    enabled boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
);
