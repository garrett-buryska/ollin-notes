CREATE TABLE IF NOT EXISTS notebooks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL,
    owner_username TEXT NOT NULL DEFAULT '',
    space TEXT NOT NULL DEFAULT 'private' CHECK (space IN ('private', 'household')),
    parent_id UUID REFERENCES notebooks(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notebooks_owner_space ON notebooks(owner_id, space);
CREATE INDEX IF NOT EXISTS idx_notebooks_parent_id ON notebooks(parent_id);

ALTER TABLE notes
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'document' CHECK (kind IN ('document', 'database', 'canvas')),
    ADD COLUMN IF NOT EXISTS space TEXT NOT NULL DEFAULT 'private' CHECK (space IN ('private', 'household')),
    ADD COLUMN IF NOT EXISTS parent_notebook_id UUID REFERENCES notebooks(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS parent_database_id UUID REFERENCES notes(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_template BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

UPDATE notes
SET space = 'household'
WHERE visibility IN ('household_view', 'household_edit')
  AND space = 'private';

CREATE INDEX IF NOT EXISTS idx_notes_space ON notes(space);
CREATE INDEX IF NOT EXISTS idx_notes_kind ON notes(kind);
CREATE INDEX IF NOT EXISTS idx_notes_parent_notebook_id ON notes(parent_notebook_id);
CREATE INDEX IF NOT EXISTS idx_notes_parent_database_id ON notes(parent_database_id);
CREATE INDEX IF NOT EXISTS idx_notes_deleted_at ON notes(deleted_at);
