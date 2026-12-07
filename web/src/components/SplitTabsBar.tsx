import type { Note } from "./NotesView";

interface SplitTabsBarProps {
  openNotes: Note[];
  activeNoteId: string | null;
  splitNoteId: string;
  allNotes: Note[];
  onSelectTab: (note: Note) => void;
  onCloseTab: (noteId: string) => void;
  onToggleSplit: (noteId: string) => void;
}

export function SplitTabsBar({
  openNotes,
  activeNoteId,
  splitNoteId,
  allNotes,
  onSelectTab,
  onCloseTab,
  onToggleSplit,
}: SplitTabsBarProps) {
  const defaultSplitCandidate =
    allNotes.find((n) => n.id !== activeNoteId) ?? openNotes.find((n) => n.id !== activeNoteId);

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2 py-1.5"
      style={{
        borderColor: "var(--ollin-border)",
        backgroundColor: "var(--ollin-surface)",
      }}
    >
      <div
        role="tablist"
        aria-label="Open note tabs"
        className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1"
      >
        {openNotes.length === 0 ? (
          <span className="px-2 py-1 text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
            Select a note to open in a tab
          </span>
        ) : (
          openNotes.map((tab) => {
            const active = tab.id === activeNoteId;
            const isSplit = tab.id === splitNoteId;
            return (
              <div
                key={tab.id}
                className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors"
                style={{
                  borderColor: active ? "var(--ollin-accent)" : "var(--ollin-border)",
                  backgroundColor: active ? "var(--ollin-surface-muted)" : "transparent",
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectTab(tab)}
                  className="max-w-[160px] truncate font-medium"
                  style={{ color: "var(--ollin-ink)" }}
                >
                  {tab.title}
                </button>
                <button
                  type="button"
                  aria-label={isSplit ? `Close split for ${tab.title}` : `Split view with ${tab.title}`}
                  title={isSplit ? "Close split" : "Open in split pane"}
                  onClick={() => onToggleSplit(tab.id)}
                  className="rounded px-1 text-[10px] hover:opacity-80"
                  style={{
                    backgroundColor: isSplit ? "var(--ollin-accent)" : "var(--ollin-surface-muted)",
                    color: isSplit ? "var(--ollin-accent-ink)" : "var(--ollin-ink-muted)",
                  }}
                >
                  ◫
                </button>
                <button
                  type="button"
                  aria-label={`Close tab ${tab.title}`}
                  onClick={() => onCloseTab(tab.id)}
                  className="rounded px-1 text-[11px] hover:opacity-80"
                  style={{ color: "var(--ollin-ink-muted)" }}
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      {!splitNoteId && defaultSplitCandidate && (
        <button
          type="button"
          onClick={() => onToggleSplit(defaultSplitCandidate.id)}
          className="shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
          style={{
            borderColor: "var(--ollin-border)",
            backgroundColor: "var(--ollin-surface-muted)",
            color: "var(--ollin-ink)",
          }}
        >
          Open Split Pane
        </button>
      )}
    </div>
  );
}
