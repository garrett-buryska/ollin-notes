import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@excalidraw/excalidraw/index.css";
import { CURATED_THEMES, isDarkTheme, type AppearanceProfile } from "../lib/appearance";
import type { Note } from "./NotesView";

const LazyExcalidraw = lazy(() =>
  import("@excalidraw/excalidraw").then((mod) => ({ default: mod.Excalidraw })),
);

export interface EmbeddedNoteCardData {
  type: "ollin-note-card";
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
  customData?: EmbeddedNoteCardData | Record<string, unknown>;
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

interface CanvasEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  readOnly?: boolean;
  noteId?: string;
  appearance: AppearanceProfile;
  availableNotes?: Note[];
  onOpenNote?: (noteId: string) => void;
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
            viewBackgroundColor: defaultBg,
            ...(parsed.appState ?? {}),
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

function isEmbeddedNoteCard(customData: unknown): customData is EmbeddedNoteCardData {
  if (!customData || typeof customData !== "object") return false;
  const cd = customData as Partial<EmbeddedNoteCardData>;
  return cd.type === "ollin-note-card" && typeof cd.ollinNoteId === "string" && cd.ollinNoteId.length > 0;
}

export function extractEmbeddedNoteCards(elements: readonly CanvasSceneElement[]): EmbeddedNoteCardData[] {
  const seen = new Set<string>();
  const cards: EmbeddedNoteCardData[] = [];
  for (const el of elements) {
    if (el.isDeleted) continue;
    if (isEmbeddedNoteCard(el.customData) && !seen.has(el.customData.ollinNoteId)) {
      seen.add(el.customData.ollinNoteId);
      cards.push(el.customData);
    }
  }
  return cards;
}

function createEmbeddedNoteCardElements(
  targetNote: Note,
  existingCount: number,
  dark: boolean,
): CanvasSceneElement[] {
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const groupId = `ollin-card-group-${uid}`;
  const x = 120 + (existingCount % 4) * 260;
  const y = 100 + Math.floor(existingCount / 4) * 160;
  const customData: EmbeddedNoteCardData = {
    type: "ollin-note-card",
    ollinNoteId: targetNote.id,
    ollinNoteTitle: targetNote.title,
    ollinNoteKind: targetNote.kind ?? "document",
  };
  const strokeColor = dark ? "#d4a373" : "#8c4a2f";
  const backgroundColor = dark ? "#1e2128" : "#fffdf8";
  const textColor = dark ? "#eae6df" : "#231f1b";
  const kindLabel = (targetNote.kind ?? "document").toUpperCase();

  return [
    {
      id: `ollin-card-rect-${uid}`,
      type: "rectangle",
      x,
      y,
      width: 240,
      height: 110,
      angle: 0,
      strokeColor,
      backgroundColor,
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [groupId],
      roundness: { type: 3 },
      seed: Math.floor(Math.random() * 1_000_000),
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      customData,
    },
    {
      id: `ollin-card-text-${uid}`,
      type: "text",
      x: x + 16,
      y: y + 18,
      width: 208,
      height: 74,
      angle: 0,
      strokeColor: textColor,
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [groupId],
      text: `[${kindLabel}]\n${targetNote.title}`,
      fontSize: 16,
      fontFamily: 1,
      textAlign: "left",
      verticalAlign: "top",
      seed: Math.floor(Math.random() * 1_000_000),
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      customData,
    },
  ];
}

export function CanvasEditor({
  value,
  onChange,
  readOnly = false,
  noteId,
  appearance,
  availableNotes = [],
  onOpenNote,
}: CanvasEditorProps) {
  const dark = resolveCanvasDark(appearance);
  const themeBg = resolveCanvasBackground(appearance);

  const initialScene = useMemo(
    () => parseCanvasScene(value, themeBg),
    // Re-compute only when switching to a different noteId
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [noteId],
  );

  const [sceneElements, setSceneElements] = useState<readonly CanvasSceneElement[]>(initialScene.elements);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [inspectedCard, setInspectedCard] = useState<EmbeddedNoteCardData | null>(null);

  const lastSerializedRef = useRef<string>(
    serializeCanvasScene(initialScene.elements, initialScene.appState, initialScene.files),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);

  useEffect(() => {
    const parsed = parseCanvasScene(value, themeBg);
    setSceneElements(parsed.elements);
    lastSerializedRef.current = serializeCanvasScene(parsed.elements, parsed.appState, parsed.files);
  }, [noteId, themeBg, value]);

  useEffect(() => {
    if (!excalidrawAPI?.updateScene) return;
    excalidrawAPI.updateScene({
      appState: { viewBackgroundColor: themeBg },
    });
  }, [excalidrawAPI, themeBg]);

  const handleSceneChange = useCallback(
    (
      elements: readonly CanvasSceneElement[],
      appState: Record<string, unknown>,
      files: Record<string, unknown>,
    ) => {
      setSceneElements(elements);
      if (readOnly) return;
      const nextSerialized = serializeCanvasScene(elements, appState, files);
      if (nextSerialized === lastSerializedRef.current) return;
      lastSerializedRef.current = nextSerialized;
      onChange(nextSerialized);
    },
    [onChange, readOnly],
  );

  const embeddedCards = useMemo(() => extractEmbeddedNoteCards(sceneElements), [sceneElements]);

  const embeddableNotes = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return availableNotes
      .filter((n) => n.id !== noteId)
      .filter((n) => !q || n.title.toLowerCase().includes(q));
  }, [availableNotes, noteId, pickerQuery]);

  function handleEmbedNote(targetNote: Note) {
    if (readOnly) return;
    const currentElements: readonly CanvasSceneElement[] = excalidrawAPI?.getSceneElements
      ? excalidrawAPI.getSceneElements()
      : sceneElements;
    const currentAppState: Record<string, unknown> = excalidrawAPI?.getAppState
      ? excalidrawAPI.getAppState()
      : { viewBackgroundColor: themeBg };
    const currentFiles: Record<string, unknown> = excalidrawAPI?.getFiles
      ? excalidrawAPI.getFiles()
      : {};

    const newEls = createEmbeddedNoteCardElements(targetNote, embeddedCards.length, dark);
    const nextElements = [...currentElements, ...newEls];

    if (excalidrawAPI?.updateScene) {
      excalidrawAPI.updateScene({ elements: nextElements });
    }
    handleSceneChange(nextElements, currentAppState, currentFiles);
    setPickerOpen(false);
    setPickerQuery("");
  }

  function handleCanvasDoubleClick() {
    if (!excalidrawAPI?.getAppState || !excalidrawAPI?.getSceneElements) return;
    const appState = excalidrawAPI.getAppState() as { selectedElementIds?: Record<string, boolean> };
    const selectedIds = appState.selectedElementIds ?? {};
    const elements = excalidrawAPI.getSceneElements() as CanvasSceneElement[];
    const selectedCard = elements.find(
      (el) => selectedIds[el.id] && isEmbeddedNoteCard(el.customData),
    );
    if (selectedCard && isEmbeddedNoteCard(selectedCard.customData)) {
      setInspectedCard(selectedCard.customData);
    }
  }

  const inspectedLiveNote = inspectedCard
    ? availableNotes.find((n) => n.id === inspectedCard.ollinNoteId) ?? null
    : null;

  return (
    <div
      className="flex flex-col overflow-hidden rounded-xl border"
      style={{
        borderColor: "var(--ollin-border, #d6d3d1)",
        backgroundColor: themeBg,
      }}
    >
      <div
        aria-label="Canvas toolbar"
        className="relative flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          borderColor: "var(--ollin-border, #d6d3d1)",
          backgroundColor: "var(--ollin-surface, #fffdf8)",
          color: "var(--ollin-ink, #231f1b)",
        }}
      >
        <div className="flex items-center gap-2">
          <span className="font-medium">Spatial Canvas</span>
          <span style={{ color: "var(--ollin-ink-muted, #6c645b)" }}>
            Pan, draw, or embed live Notes
          </span>
        </div>

        {!readOnly && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setPickerOpen((prev) => !prev)}
              className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
              style={{
                borderColor: "var(--ollin-border, #d6d3d1)",
                backgroundColor: "var(--ollin-surface, #fffdf8)",
                color: "var(--ollin-ink, #231f1b)",
              }}
            >
              Embed Note
            </button>

            {pickerOpen && (
              <div
                role="dialog"
                aria-label="Choose note to embed"
                className="absolute right-0 top-full z-30 mt-1 w-64 rounded-xl border p-2 shadow-lg"
                style={{
                  borderColor: "var(--ollin-border, #d6d3d1)",
                  backgroundColor: "var(--ollin-surface, #fffdf8)",
                  color: "var(--ollin-ink, #231f1b)",
                }}
              >
                <input
                  type="text"
                  aria-label="Filter notes to embed"
                  placeholder="Search notes…"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  className="mb-2 w-full rounded-lg border px-2 py-1 text-xs focus:outline-none"
                  style={{ borderColor: "var(--ollin-border, #d6d3d1)" }}
                />
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {embeddableNotes.length === 0 ? (
                    <p className="px-2 py-1.5 text-xs" style={{ color: "var(--ollin-ink-muted, #6c645b)" }}>
                      No matching notes available.
                    </p>
                  ) : (
                    embeddableNotes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => handleEmbedNote(n)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-stone-100/70"
                      >
                        <span className="truncate font-medium">{n.title}</span>
                        <span
                          className="ml-2 shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase"
                          style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
                        >
                          {n.kind ?? "document"}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {embeddedCards.length > 0 && (
        <div
          aria-label="Embedded notes on canvas"
          className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
          style={{
            borderColor: "var(--ollin-border, #d6d3d1)",
            backgroundColor: "var(--ollin-surface, #fffdf8)",
          }}
        >
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
          >
            Embedded Notes:
          </span>
          {embeddedCards.map((card) => {
            const liveNote = availableNotes.find((n) => n.id === card.ollinNoteId);
            const displayTitle = liveNote?.title ?? card.ollinNoteTitle;
            const displayKind = liveNote?.kind ?? card.ollinNoteKind ?? "document";
            const snippet = liveNote?.body
              ? liveNote.body.replace(/\s+/g, " ").trim().slice(0, 60)
              : "";
            return (
              <div
                key={card.ollinNoteId}
                data-testid={`embedded-note-card-${card.ollinNoteId}`}
                onDoubleClick={() => setInspectedCard(card)}
                title="Double-click to inspect or open Note"
                className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs transition-colors hover:opacity-85"
                style={{
                  borderColor: "var(--ollin-border, #d6d3d1)",
                  backgroundColor: themeBg,
                  color: "var(--ollin-ink, #231f1b)",
                }}
              >
                <span className="rounded px-1 py-0.5 text-[10px] font-semibold uppercase opacity-75">
                  {displayKind}
                </span>
                <span className="font-medium">{displayTitle}</span>
                {snippet && (
                  <span
                    className="hidden max-w-[160px] truncate sm:inline"
                    style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
                  >
                    {snippet}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div
        className="relative h-[560px] w-full"
        data-testid="canvas-workspace"
        data-canvas-theme={dark ? "dark" : "light"}
        onDoubleClick={handleCanvasDoubleClick}
      >
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-xs" style={{ color: "var(--ollin-ink-muted, #6c645b)" }}>
              Loading canvas…
            </div>
          }
        >
          <LazyExcalidraw
            key={noteId ?? "new-canvas"}
            excalidrawAPI={(api) => setExcalidrawAPI(api)}
            theme={dark ? "dark" : "light"}
            viewModeEnabled={readOnly}
            initialData={{
              elements: initialScene.elements as never[],
              appState: initialScene.appState,
              files: initialScene.files as never,
            }}
            onChange={(elements, appState, files) =>
              handleSceneChange(
                elements as unknown as readonly CanvasSceneElement[],
                appState as unknown as Record<string, unknown>,
                files as unknown as Record<string, unknown>,
              )
            }
          />
        </Suspense>
      </div>

      {inspectedCard && (
        <div
          role="dialog"
          aria-label="Inspect embedded note"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div
            className="w-full max-w-md space-y-3 rounded-xl border p-5 shadow-xl"
            style={{
              borderColor: "var(--ollin-border, #d6d3d1)",
              backgroundColor: "var(--ollin-surface, #fffdf8)",
              color: "var(--ollin-ink, #231f1b)",
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
                >
                  {inspectedLiveNote?.kind ?? inspectedCard.ollinNoteKind ?? "document"}
                </span>
                <h3 className="text-base font-semibold">
                  {inspectedLiveNote?.title ?? inspectedCard.ollinNoteTitle}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close embedded note inspector"
                onClick={() => setInspectedCard(null)}
                className="rounded-lg border px-2 py-1 text-xs hover:opacity-80"
                style={{ borderColor: "var(--ollin-border, #d6d3d1)" }}
              >
                Close
              </button>
            </div>

            <div
              className="max-h-48 overflow-y-auto rounded-lg border p-3 text-sm whitespace-pre-wrap"
              style={{
                borderColor: "var(--ollin-border, #d6d3d1)",
                backgroundColor: themeBg,
              }}
            >
              {inspectedLiveNote
                ? inspectedLiveNote.body || "(Empty note)"
                : "This note is not currently loaded or may have been deleted."}
            </div>

            <div className="flex justify-end gap-2">
              {inspectedLiveNote && onOpenNote && (
                <button
                  type="button"
                  onClick={() => {
                    const targetId = inspectedLiveNote.id;
                    setInspectedCard(null);
                    onOpenNote(targetId);
                  }}
                  className="rounded-lg px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: "var(--ollin-accent, #8c4a2f)",
                    color: "var(--ollin-accent-ink, #ffffff)",
                  }}
                >
                  Open / Edit Note
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
