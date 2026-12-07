export type ThemeId =
  | "vellum-paper"
  | "ink-linen"
  | "sage-herbarium"
  | "nocturne-studio"
  | "warm-espresso"
  | "nordic-chalk"
  | "midnight-velvet"
  | "custom";

export type PaperTexture = "blank" | "dot-grid" | "ruled" | "subtle-grain";
export type CornerRadius = "sharp" | "soft" | "rounded";
export type FontPairing = "literary" | "editorial" | "atelier-mono" | "modern-sans";
export type PageWidth = "compact" | "standard" | "wide" | "full";
export type WorkspaceLayout = "atelier-3pane" | "focus-zen" | "split-tabs" | "card-gallery";

export interface CustomTokens {
  accent?: string;
  surface?: string;
  canvas?: string;
}

export interface LayoutState {
  open_tabs?: string[];
  active_tab?: string;
  split_note_id?: string;
  sidebar_collapsed?: boolean;
  inspector_open?: boolean;
}

export interface AppearanceProfile {
  member_id?: string;
  theme_id: ThemeId;
  custom_tokens: CustomTokens;
  paper_texture: PaperTexture;
  corner_radius: CornerRadius;
  font_pairing: FontPairing;
  font_size_px: number;
  line_height: number;
  page_width: PageWidth;
  workspace_layout: WorkspaceLayout;
  layout_state: LayoutState;
  updated_at?: string;
}

export const APPEARANCE_STORAGE_KEY = "ollin-notes-appearance";

export const DEFAULT_APPEARANCE: AppearanceProfile = {
  theme_id: "vellum-paper",
  custom_tokens: {},
  paper_texture: "blank",
  corner_radius: "soft",
  font_pairing: "literary",
  font_size_px: 16,
  line_height: 1.65,
  page_width: "standard",
  workspace_layout: "atelier-3pane",
  layout_state: {
    open_tabs: [],
    active_tab: "",
    split_note_id: "",
    sidebar_collapsed: false,
    inspector_open: true,
  },
};

export interface WorkspaceLayoutMeta {
  id: WorkspaceLayout;
  label: string;
  shortLabel: string;
  description: string;
  shortcut: string;
  supportsSidebar: boolean;
  supportsInspector: boolean;
}

export const WORKSPACE_LAYOUTS: WorkspaceLayoutMeta[] = [
  {
    id: "atelier-3pane",
    label: "Atelier 3-Pane",
    shortLabel: "3-Pane",
    description: "Spaces & notebooks sidebar, paper editor, and context inspector",
    shortcut: "1",
    supportsSidebar: true,
    supportsInspector: true,
  },
  {
    id: "focus-zen",
    label: "Focus / Zen",
    shortLabel: "Focus",
    description: "Distraction-free writing canvas with collapsible navigation",
    shortcut: "2",
    supportsSidebar: false,
    supportsInspector: false,
  },
  {
    id: "split-tabs",
    label: "Split & Multi-Tab",
    shortLabel: "Split Tabs",
    description: "Open multiple notes in tabs with side-by-side split view",
    shortcut: "3",
    supportsSidebar: true,
    supportsInspector: false,
  },
  {
    id: "card-gallery",
    label: "Card / Gallery",
    shortLabel: "Gallery",
    description: "Visual card grid of notes with quick-open editor drawer",
    shortcut: "4",
    supportsSidebar: false,
    supportsInspector: false,
  },
];

export function getWorkspaceLayoutMeta(layout: WorkspaceLayout): WorkspaceLayoutMeta {
  return WORKSPACE_LAYOUTS.find((l) => l.id === layout) ?? WORKSPACE_LAYOUTS[0];
}

export interface CuratedThemeMeta {
  id: Exclude<ThemeId, "custom">;
  name: string;
  description: string;
  isDark: boolean;
  swatches: {
    canvas: string;
    surface: string;
    ink: string;
    accent: string;
  };
}

export const CURATED_THEMES: CuratedThemeMeta[] = [
  {
    id: "vellum-paper",
    name: "Vellum Paper",
    description: "Warm archival cream with terracotta ink",
    isDark: false,
    swatches: { canvas: "#faf7f0", surface: "#fffdf8", ink: "#231f1b", accent: "#8c4a2f" },
  },
  {
    id: "ink-linen",
    name: "Ink & Linen",
    description: "Crisp bookcloth linen with Prussian blue",
    isDark: false,
    swatches: { canvas: "#f6f4ee", surface: "#ffffff", ink: "#1c232b", accent: "#2d5a7b" },
  },
  {
    id: "sage-herbarium",
    name: "Sage Herbarium",
    description: "Botanical parchment with pressed-moss accents",
    isDark: false,
    swatches: { canvas: "#f3f6f1", surface: "#fbfcf9", ink: "#1d2a22", accent: "#4a6b53" },
  },
  {
    id: "nordic-chalk",
    name: "Nordic Chalk",
    description: "Gallery chalk white with cool slate",
    isDark: false,
    swatches: { canvas: "#f8f9fa", surface: "#ffffff", ink: "#1e2226", accent: "#3e5c76" },
  },
  {
    id: "nocturne-studio",
    name: "Nocturne Studio",
    description: "Late-night charcoal with warm brass",
    isDark: true,
    swatches: { canvas: "#16181d", surface: "#1e2128", ink: "#eae6df", accent: "#d4a373" },
  },
  {
    id: "warm-espresso",
    name: "Warm Espresso",
    description: "Roasted umber with copper highlights",
    isDark: true,
    swatches: { canvas: "#1e1815", surface: "#28201c", ink: "#f0e6dc", accent: "#c98a5b" },
  },
  {
    id: "midnight-velvet",
    name: "Midnight Velvet",
    description: "Deep indigo-obsidian with soft lavender",
    isDark: true,
    swatches: { canvas: "#11131e", surface: "#191c2b", ink: "#e8eaf2", accent: "#9d8df1" },
  },
];

export const PAPER_TEXTURES: { id: PaperTexture; label: string }[] = [
  { id: "blank", label: "Blank" },
  { id: "dot-grid", label: "Dot Grid" },
  { id: "ruled", label: "Ruled" },
  { id: "subtle-grain", label: "Subtle Grain" },
];

export const CORNER_RADII: { id: CornerRadius; label: string }[] = [
  { id: "sharp", label: "Sharp" },
  { id: "soft", label: "Soft" },
  { id: "rounded", label: "Rounded" },
];

export const FONT_PAIRINGS: { id: FontPairing; label: string; sample: string }[] = [
  { id: "literary", label: "Literary Serif", sample: "Serif + Serif" },
  { id: "editorial", label: "Editorial Mix", sample: "Serif + Sans" },
  { id: "modern-sans", label: "Modern Sans", sample: "Sans + Sans" },
  { id: "atelier-mono", label: "Atelier Mono", sample: "Mono + Sans" },
];

export const PAGE_WIDTHS: { id: PageWidth; label: string; width: string }[] = [
  { id: "compact", label: "Compact", width: "640px" },
  { id: "standard", label: "Standard", width: "780px" },
  { id: "wide", label: "Wide", width: "1040px" },
  { id: "full", label: "Full", width: "100%" },
];

export function isDarkTheme(themeId: ThemeId): boolean {
  const found = CURATED_THEMES.find((t) => t.id === themeId);
  return found ? found.isDark : false;
}

export function applyAppearanceToDocument(profile: AppearanceProfile): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = profile.theme_id;
  root.dataset.paperTexture = profile.paper_texture;
  root.dataset.cornerRadius = profile.corner_radius;
  root.dataset.fontPairing = profile.font_pairing;
  root.dataset.pageWidth = profile.page_width;
  root.dataset.workspaceLayout = profile.workspace_layout;

  root.style.setProperty("--ollin-font-size", `${profile.font_size_px}px`);
  root.style.setProperty("--ollin-line-height", String(profile.line_height));

  const customKeys: (keyof CustomTokens)[] = ["accent", "surface", "canvas"];
  for (const key of customKeys) {
    const val = profile.custom_tokens?.[key]?.trim();
    if (val) {
      root.style.setProperty(`--ollin-${key}`, val);
    } else {
      root.style.removeProperty(`--ollin-${key}`);
    }
  }
}

export function saveAppearanceToStorage(profile: AppearanceProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export async function saveAppearanceToServer(
  profile: AppearanceProfile,
): Promise<AppearanceProfile | null> {
  const res = await fetch("/api/appearance", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      theme_id: profile.theme_id,
      custom_tokens: profile.custom_tokens,
      paper_texture: profile.paper_texture,
      corner_radius: profile.corner_radius,
      font_pairing: profile.font_pairing,
      font_size_px: profile.font_size_px,
      line_height: profile.line_height,
      page_width: profile.page_width,
      workspace_layout: profile.workspace_layout,
      layout_state: profile.layout_state,
    }),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? "Failed to save appearance");
  }
  const data = (await res.json()) as { appearance?: AppearanceProfile };
  return data.appearance ?? null;
}

export function loadAppearanceFromStorage(): AppearanceProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppearanceProfile>;
    return {
      ...DEFAULT_APPEARANCE,
      ...parsed,
      custom_tokens: parsed.custom_tokens ?? {},
      layout_state: {
        ...DEFAULT_APPEARANCE.layout_state,
        ...(parsed.layout_state ?? {}),
      },
    };
  } catch {
    return null;
  }
}
