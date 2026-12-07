import { CURATED_THEMES, isDarkTheme, type AppearanceProfile } from "./appearance";

export interface EmbeddedNoteData {
  type: "ollin-note-embed";
  ollinNoteId: string;
  ollinNoteTitle: string;
  ollinNoteKind?: string;
}

export interface CanvasSceneElement {
  id: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  isDeleted?: boolean;
  customData?: EmbeddedNoteData | Record<string, unknown>;
  [key: string]: unknown;
}

export interface CanvasSceneData {
  type: "excalidraw";
  version: number;
  source: string;
  elements: CanvasSceneElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

export function resolveCanvasBackground(appearance: AppearanceProfile): string {
  if (appearance.custom_tokens?.canvas) {
    return appearance.custom_tokens.canvas;
  }
  const meta = CURATED_THEMES.find((t) => t.id === appearance.theme_id);
  if (meta) {
    return meta.swatches.canvas;
  }
  return isDarkTheme(appearance.theme_id) ? "#16181d" : "#faf7f0";
}

function isHexDark(hex: string): boolean {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

export function resolveCanvasDark(appearance: AppearanceProfile): boolean {
  if (appearance.theme_id === "custom" && appearance.custom_tokens?.canvas) {
    return isHexDark(appearance.custom_tokens.canvas);
  }
  return isDarkTheme(appearance.theme_id);
}

export function parseCanvasScene(raw: string, defaultBg: string): CanvasSceneData {
  if (raw && raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as Partial<CanvasSceneData>;
      if (Array.isArray(parsed.elements)) {
        return {
          type: "excalidraw",
          version: 2,
          source: "ollin-notes",
          elements: parsed.elements,
          appState: {
            ...(parsed.appState ?? {}),
            viewBackgroundColor: defaultBg,
          },
          files: parsed.files ?? {},
        };
      }
    } catch {
      // Fallback to empty scene if raw body is not valid scene JSON.
    }
  }
  return {
    type: "excalidraw",
    version: 2,
    source: "ollin-notes",
    elements: [],
    appState: { viewBackgroundColor: defaultBg },
    files: {},
  };
}

export function serializeCanvasScene(
  elements: readonly CanvasSceneElement[],
  appState: Record<string, unknown>,
  files: Record<string, unknown>,
): string {
  const activeElements = elements.filter((el) => !el.isDeleted);
  return JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "ollin-notes",
    elements: activeElements,
    appState: {
      viewBackgroundColor: appState.viewBackgroundColor,
      gridSize: appState.gridSize ?? null,
    },
    files: files ?? {},
  });
}

export function isEmbeddedNoteElement(customData: unknown): customData is EmbeddedNoteData {
  if (!customData || typeof customData !== "object") return false;
  const cd = customData as { type?: string; ollinNoteId?: unknown };
  return (
    (cd.type === "ollin-note-embed" || cd.type === "ollin-note-card") &&
    typeof cd.ollinNoteId === "string" &&
    cd.ollinNoteId.length > 0
  );
}

export function extractEmbeddedNotes(elements: readonly CanvasSceneElement[]): EmbeddedNoteData[] {
  const seen = new Set<string>();
  const items: EmbeddedNoteData[] = [];
  for (const el of elements) {
    if (el.isDeleted) continue;
    if (isEmbeddedNoteElement(el.customData) && !seen.has(el.customData.ollinNoteId)) {
      seen.add(el.customData.ollinNoteId);
      items.push(el.customData);
    }
  }
  return items;
}

function baseElementFields(groupId: string, customData: EmbeddedNoteData) {
  return {
    angle: 0,
    fillStyle: "solid",
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [groupId],
    seed: Math.floor(Math.random() * 1_000_000),
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    customData,
  };
}

export function createEmbeddedNoteElements(
  targetNote: { id: string; title: string; kind?: string },
  existingCount: number,
  dark: boolean,
): CanvasSceneElement[] {
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const groupId = `ollin-embed-group-${uid}`;
  const x = 120 + (existingCount % 4) * 260;
  const y = 100 + Math.floor(existingCount / 4) * 160;
  const customData: EmbeddedNoteData = {
    type: "ollin-note-embed",
    ollinNoteId: targetNote.id,
    ollinNoteTitle: targetNote.title,
    ollinNoteKind: targetNote.kind ?? "document",
  };
  const shared = baseElementFields(groupId, customData);
  const strokeColor = dark ? "#d4a373" : "#8c4a2f";
  const backgroundColor = dark ? "#1e2128" : "#fffdf8";
  const textColor = dark ? "#eae6df" : "#231f1b";
  const kindLabel = (targetNote.kind ?? "document").toUpperCase();

  return [
    {
      ...shared,
      id: `ollin-embed-rect-${uid}`,
      type: "rectangle",
      x,
      y,
      width: 240,
      height: 110,
      strokeColor,
      backgroundColor,
      strokeWidth: 2,
      roundness: { type: 3 },
    },
    {
      ...shared,
      id: `ollin-embed-text-${uid}`,
      type: "text",
      x: x + 16,
      y: y + 18,
      width: 208,
      height: 74,
      strokeColor: textColor,
      backgroundColor: "transparent",
      strokeWidth: 1,
      text: `[${kindLabel}]\n${targetNote.title}`,
      fontSize: 16,
      fontFamily: 1,
      textAlign: "left",
      verticalAlign: "top",
    },
  ];
}
