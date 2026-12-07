import {
  CORNER_RADII,
  CURATED_THEMES,
  DEFAULT_APPEARANCE,
  FONT_PAIRINGS,
  PAGE_WIDTHS,
  PAPER_TEXTURES,
  WORKSPACE_LAYOUTS,
  type AppearanceProfile,
  type CustomTokens,
} from "../lib/appearance";

interface AppearanceStudioProps {
  open: boolean;
  profile: AppearanceProfile;
  saving: boolean;
  error: string | null;
  onChange: (next: AppearanceProfile) => void;
  onClose: () => void;
}

function optionButtonStyle(selected: boolean) {
  return {
    borderRadius: "var(--ollin-radius)",
    borderColor: selected ? "var(--ollin-accent)" : "var(--ollin-border)",
    backgroundColor: selected ? "var(--ollin-surface-muted)" : "transparent",
  };
}

export function AppearanceStudio({
  open,
  profile,
  saving,
  error,
  onChange,
  onClose,
}: AppearanceStudioProps) {
  if (!open) return null;

  const activeThemeMeta =
    CURATED_THEMES.find((t) => t.id === profile.theme_id) ?? CURATED_THEMES[0];

  const updateField = <K extends keyof AppearanceProfile>(key: K, value: AppearanceProfile[K]) => {
    onChange({ ...profile, [key]: value });
  };

  const updateCustomToken = (key: keyof CustomTokens, value: string) => {
    onChange({
      ...profile,
      custom_tokens: {
        ...profile.custom_tokens,
        [key]: value,
      },
    });
  };

  const resetCustomTokens = () => {
    onChange({
      ...profile,
      custom_tokens: {},
    });
  };

  const resetAllDefaults = () => {
    onChange({
      ...DEFAULT_APPEARANCE,
      member_id: profile.member_id,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Theme & Typography Studio"
        className="h-full w-full max-w-md overflow-y-auto border-l p-6 shadow-2xl flex flex-col gap-6"
        style={{
          backgroundColor: "var(--ollin-surface)",
          color: "var(--ollin-ink)",
          borderColor: "var(--ollin-border)",
        }}
      >
        <div className="flex items-start justify-between gap-4 border-b pb-4" style={{ borderColor: "var(--ollin-border)" }}>
          <div>
            <h2 className="text-lg font-semibold" style={{ fontFamily: "var(--ollin-font-display)" }}>
              Theme &amp; Typography Studio
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--ollin-ink-muted)" }}>
              {saving ? "Saving appearance…" : "Live preview · Synced to your Appearance Profile"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Theme & Typography Studio"
            className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
          >
            Done
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        {/* Curated Themes */}
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ollin-ink-muted)" }}>
            Curated Themes
          </h3>
          <div className="grid grid-cols-1 gap-2">
            {CURATED_THEMES.map((theme) => {
              const selected = profile.theme_id === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => updateField("theme_id", theme.id)}
                  aria-pressed={selected}
                  className="flex items-center justify-between gap-3 border px-3 py-2.5 text-left transition"
                  style={optionButtonStyle(selected)}
                >
                  <div>
                    <div className="text-sm font-medium">{theme.name}</div>
                    <div className="text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
                      {theme.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                    <span
                      className="h-4 w-4 rounded-full border"
                      style={{ backgroundColor: theme.swatches.canvas, borderColor: "var(--ollin-border)" }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border"
                      style={{ backgroundColor: theme.swatches.surface, borderColor: "var(--ollin-border)" }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border"
                      style={{ backgroundColor: theme.swatches.accent, borderColor: "var(--ollin-border)" }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Custom Theme Builder */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ollin-ink-muted)" }}>
              Custom Theme Builder
            </h3>
            {Object.keys(profile.custom_tokens).length > 0 && (
              <button
                type="button"
                onClick={resetCustomTokens}
                className="text-xs underline"
                style={{ color: "var(--ollin-accent)" }}
              >
                Clear overrides
              </button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span>Accent color</span>
              <input
                type="color"
                aria-label="Accent color"
                value={profile.custom_tokens.accent ?? activeThemeMeta.swatches.accent}
                onChange={(e) => updateCustomToken("accent", e.target.value)}
                className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
                style={{ borderColor: "var(--ollin-border)" }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span>Surface color</span>
              <input
                type="color"
                aria-label="Surface color"
                value={profile.custom_tokens.surface ?? activeThemeMeta.swatches.surface}
                onChange={(e) => updateCustomToken("surface", e.target.value)}
                className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
                style={{ borderColor: "var(--ollin-border)" }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span>Canvas color</span>
              <input
                type="color"
                aria-label="Canvas color"
                value={profile.custom_tokens.canvas ?? activeThemeMeta.swatches.canvas}
                onChange={(e) => updateCustomToken("canvas", e.target.value)}
                className="h-8 w-full cursor-pointer rounded border bg-transparent p-0.5"
                style={{ borderColor: "var(--ollin-border)" }}
              />
            </label>
          </div>
        </section>

        {/* Paper Texture & Corner Radius */}
        <section className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ollin-ink-muted)" }}>
            Paper &amp; Geometry
          </h3>
          <div className="space-y-1.5">
            <span className="text-xs font-medium">Paper Texture</span>
            <div className="grid grid-cols-2 gap-1.5">
              {PAPER_TEXTURES.map((tex) => {
                const selected = profile.paper_texture === tex.id;
                return (
                  <button
                    key={tex.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateField("paper_texture", tex.id)}
                    className="border px-2.5 py-1.5 text-xs font-medium transition"
                    style={{
                      borderRadius: "var(--ollin-radius)",
                      borderColor: selected ? "var(--ollin-accent)" : "var(--ollin-border)",
                      backgroundColor: selected ? "var(--ollin-surface-muted)" : "transparent",
                    }}
                  >
                    {tex.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium">Corner Radius</span>
            <div className="grid grid-cols-3 gap-1.5">
              {CORNER_RADII.map((rad) => {
                const selected = profile.corner_radius === rad.id;
                return (
                  <button
                    key={rad.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateField("corner_radius", rad.id)}
                    className="border px-2.5 py-1.5 text-xs font-medium transition"
                    style={{
                      borderRadius: "var(--ollin-radius)",
                      borderColor: selected ? "var(--ollin-accent)" : "var(--ollin-border)",
                      backgroundColor: selected ? "var(--ollin-surface-muted)" : "transparent",
                    }}
                  >
                    {rad.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Typography & Page Width */}
        <section className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ollin-ink-muted)" }}>
            Typography &amp; Page Width
          </h3>

          <div className="grid grid-cols-2 gap-1.5">
            {FONT_PAIRINGS.map((fp) => {
              const selected = profile.font_pairing === fp.id;
              return (
                <button
                  key={fp.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => updateField("font_pairing", fp.id)}
                  className="border px-2.5 py-2 text-left transition"
                  style={optionButtonStyle(selected)}
                >
                  <div className="text-xs font-medium">{fp.label}</div>
                  <div className="text-[11px]" style={{ color: "var(--ollin-ink-muted)" }}>
                    {fp.sample}
                  </div>
                </button>
              );
            })}
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span>Font Size</span>
              <span className="tabular-nums" style={{ color: "var(--ollin-ink-muted)" }}>
                {profile.font_size_px}px
              </span>
            </div>
            <input
              type="range"
              aria-label="Font size"
              min={13}
              max={22}
              step={1}
              value={profile.font_size_px}
              onChange={(e) => updateField("font_size_px", Number(e.target.value))}
              className="w-full"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span>Line Height</span>
              <span className="tabular-nums" style={{ color: "var(--ollin-ink-muted)" }}>
                {profile.line_height.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              aria-label="Line height"
              min={1.3}
              max={2.1}
              step={0.05}
              value={profile.line_height}
              onChange={(e) => updateField("line_height", Number(e.target.value))}
              className="w-full"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-xs font-medium">Page Width</span>
            <div className="grid grid-cols-4 gap-1.5">
              {PAGE_WIDTHS.map((pw) => {
                const selected = profile.page_width === pw.id;
                return (
                  <button
                    key={pw.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateField("page_width", pw.id)}
                    className="border px-2 py-1.5 text-xs font-medium transition"
                    style={{
                      borderRadius: "var(--ollin-radius)",
                      borderColor: selected ? "var(--ollin-accent)" : "var(--ollin-border)",
                      backgroundColor: selected ? "var(--ollin-surface-muted)" : "transparent",
                    }}
                  >
                    {pw.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Workspace Layout */}
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ollin-ink-muted)" }}>
            Workspace Layout
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            {WORKSPACE_LAYOUTS.map((layout) => {
              const selected = profile.workspace_layout === layout.id;
              return (
                <button
                  key={layout.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => updateField("workspace_layout", layout.id)}
                  className="border px-2.5 py-2 text-left transition"
                  style={optionButtonStyle(selected)}
                >
                  <div className="text-xs font-medium">{layout.label}</div>
                  <div className="text-[10px] mt-0.5" style={{ color: "var(--ollin-ink-muted)" }}>
                    Alt+{layout.shortcut}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Live Specimen Preview */}
        <section className="ollin-paper-surface border p-4 space-y-1.5">
          <div
            className="text-base font-semibold"
            style={{ fontFamily: "var(--ollin-font-display)" }}
          >
            Atelier Specimen
          </div>
          <p
            style={{
              fontFamily: "var(--ollin-font-body)",
              fontSize: "var(--ollin-font-size)",
              lineHeight: "var(--ollin-line-height)",
            }}
          >
            Marginalia, field notes, and quiet drafts belong on paper that feels like your own desk.
          </p>
        </section>

        <div className="pt-2 border-t flex items-center justify-between" style={{ borderColor: "var(--ollin-border)" }}>
          <button
            type="button"
            onClick={resetAllDefaults}
            className="text-xs underline"
            style={{ color: "var(--ollin-ink-muted)" }}
          >
            Reset to defaults
          </button>
        </div>
      </div>
    </div>
  );
}
