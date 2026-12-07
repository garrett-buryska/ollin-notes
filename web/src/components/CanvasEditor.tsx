import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "@excalidraw/excalidraw/index.css";
import type { AppearanceProfile } from "../lib/appearance";
import {
  createEmbeddedNoteElements,
  extractEmbeddedNotes,
  isEmbeddedNoteElement,
  parseCanvasScene,
  resolveCanvasBackground,
  resolveCanvasDark,
  serializeCanvasScene,
  type CanvasSceneElement,
  type EmbeddedNoteData,
} from "../lib/canvasScene";
import type { Note } from "./NotesView";

const LazyExcalidraw = lazy(() =>
  import("@excalidraw/excalidraw").then((mod) => ({ default: mod.Excalidraw })),
);

const SURFACE_STYLE: CSSProperties = {
  borderColor: "var(--ollin-border, #d6d3d1)",
  backgroundColor: "var(--ollin-surface, #fffdf8)",
  color: "var(--ollin-ink, #231f1b)",
};

interface CanvasEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  readOnly?: boolean;
  noteId?: string;
  appearance: AppearanceProfile;
  availableNotes?: Note[];
  onOpenNote?: (noteId: string) => void;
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
  const [inspectedNote, setInspectedNote] = useState<EmbeddedNoteData | null>(null);

  const lastSerializedRef = useRef<string>(
    serializeCanvasScene(initialScene.elements, initialScene.appState, initialScene.files),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleExcalidrawAPI = useCallback((api: any) => {
    setExcalidrawAPI(api);
  }, []);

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

  useEffect(() => {
    if (!excalidrawAPI?.getSceneElements || !excalidrawAPI?.updateScene) return;
    const current = excalidrawAPI.getSceneElements() as CanvasSceneElement[];
    let changed = false;
    const synced = current.map((el) => {
      if (el.type !== "text" || !isEmbeddedNoteElement(el.customData)) return el;
      const live = availableNotes.find((n) => n.id === el.customData?.ollinNoteId);
      if (!live) return el;
      const nextText = `[${(live.kind ?? "document").toUpperCase()}]\n${live.title}`;
      if (el.text === nextText) return el;
      changed = true;
      return {
        ...el,
        text: nextText,
        customData: {
          ...el.customData,
          ollinNoteTitle: live.title,
          ollinNoteKind: live.kind ?? "document",
        },
      };
    });
    if (changed) {
      excalidrawAPI.updateScene({ elements: synced });
    }
  }, [availableNotes, excalidrawAPI]);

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

  const embeddedNotes = useMemo(() => extractEmbeddedNotes(sceneElements), [sceneElements]);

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

    const newEls = createEmbeddedNoteElements(targetNote, embeddedNotes.length, dark);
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
    const selectedEmbed = elements.find(
      (el) => selectedIds[el.id] && isEmbeddedNoteElement(el.customData),
    );
    if (selectedEmbed && isEmbeddedNoteElement(selectedEmbed.customData)) {
      setInspectedNote(selectedEmbed.customData);
    }
  }

  const inspectedLiveNote = inspectedNote
    ? availableNotes.find((n) => n.id === inspectedNote.ollinNoteId) ?? null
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
        style={SURFACE_STYLE}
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
              style={SURFACE_STYLE}
            >
              Embed Note
            </button>

            {pickerOpen && (
              <div
                role="dialog"
                aria-label="Choose note to embed"
                className="absolute right-0 top-full z-30 mt-1 w-64 rounded-xl border p-2 shadow-lg"
                style={SURFACE_STYLE}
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

      {embeddedNotes.length > 0 && (
        <div
          aria-label="Embedded notes on canvas"
          className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
          style={SURFACE_STYLE}
        >
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
          >
            Embedded Notes:
          </span>
          {embeddedNotes.map((item) => {
            const liveNote = availableNotes.find((n) => n.id === item.ollinNoteId);
            const displayTitle = liveNote?.title ?? item.ollinNoteTitle;
            const displayKind = liveNote?.kind ?? item.ollinNoteKind ?? "document";
            const snippet = liveNote?.body
              ? liveNote.body.replace(/\s+/g, " ").trim().slice(0, 60)
              : "";
            return (
              <div
                key={item.ollinNoteId}
                data-testid={`embedded-note-${item.ollinNoteId}`}
                onDoubleClick={() => setInspectedNote(item)}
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
            excalidrawAPI={handleExcalidrawAPI}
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

      {inspectedNote && (
        <div
          role="dialog"
          aria-label="Inspect embedded note"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md space-y-3 rounded-xl border p-5 shadow-xl" style={SURFACE_STYLE}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
                >
                  {inspectedLiveNote?.kind ?? inspectedNote.ollinNoteKind ?? "document"}
                </span>
                <h3 className="text-base font-semibold">
                  {inspectedLiveNote?.title ?? inspectedNote.ollinNoteTitle}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close embedded note inspector"
                onClick={() => setInspectedNote(null)}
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
                    setInspectedNote(null);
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
