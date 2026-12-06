ALTER TABLE records ADD COLUMN fulfillment jsonb NOT NULL DEFAULT '{}'::jsonb;
