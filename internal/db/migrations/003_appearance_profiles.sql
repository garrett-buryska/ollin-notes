CREATE TABLE IF NOT EXISTS appearance_profiles (
    member_id UUID PRIMARY KEY,
    theme_id TEXT NOT NULL DEFAULT 'vellum-paper' CHECK (theme_id IN (
        'vellum-paper',
        'ink-linen',
        'sage-herbarium',
        'nocturne-studio',
        'warm-espresso',
        'nordic-chalk',
        'midnight-velvet',
        'custom'
    )),
    custom_tokens JSONB NOT NULL DEFAULT '{}'::jsonb,
    paper_texture TEXT NOT NULL DEFAULT 'blank' CHECK (paper_texture IN ('blank', 'dot-grid', 'ruled', 'subtle-grain')),
    corner_radius TEXT NOT NULL DEFAULT 'soft' CHECK (corner_radius IN ('sharp', 'soft', 'rounded')),
    font_pairing TEXT NOT NULL DEFAULT 'literary' CHECK (font_pairing IN ('literary', 'editorial', 'atelier-mono', 'modern-sans')),
    font_size_px INTEGER NOT NULL DEFAULT 16 CHECK (font_size_px BETWEEN 13 AND 22),
    line_height NUMERIC(3, 2) NOT NULL DEFAULT 1.65 CHECK (line_height BETWEEN 1.30 AND 2.10),
    page_width TEXT NOT NULL DEFAULT 'standard' CHECK (page_width IN ('compact', 'standard', 'wide', 'full')),
    workspace_layout TEXT NOT NULL DEFAULT 'atelier-3pane' CHECK (workspace_layout IN ('atelier-3pane', 'focus-zen', 'split-tabs', 'card-gallery')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
