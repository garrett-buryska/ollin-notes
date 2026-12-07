CREATE TABLE IF NOT EXISTS note_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    target_note_id UUID REFERENCES notes(id) ON DELETE SET NULL,
    target_title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_note_links_source_note_id ON note_links(source_note_id);
CREATE INDEX IF NOT EXISTS idx_note_links_target_note_id ON note_links(target_note_id);
CREATE INDEX IF NOT EXISTS idx_note_links_target_title_lower ON note_links(LOWER(target_title));
