ALTER TABLE appearance_profiles
ADD COLUMN IF NOT EXISTS layout_state JSONB NOT NULL DEFAULT '{}'::jsonb;
