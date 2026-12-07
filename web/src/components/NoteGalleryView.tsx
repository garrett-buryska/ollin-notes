import type { Note, Notebook } from "./NotesView";

interface NoteGalleryViewProps {
  notes: Note[];
  notebooks: Notebook[];
  selectedId: string | null;
  onOpenNote: (note: Note) => void;
  onNewNote: () => void;
}

function stripMarkdown(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function summarizeNoteBody(note: Note): string {
  if (note.kind === "canvas") {
    if (note.body.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(note.body) as { elements?: Array<{ isDeleted?: boolean }> };
        if (Array.isArray(parsed.elements)) {
          const count = parsed.elements.filter((el) => !el.isDeleted).length;
          return count === 1 ? "Spatial canvas · 1 element" : `Spatial canvas · ${count} elements`;
        }
      } catch {
        // Fallback label
      }
    }
    return "Spatial canvas";
  }
  return stripMarkdown(note.body).slice(0, 140) || "Empty note";
}

export function NoteGalleryView({
  notes,
  notebooks,
  selectedId,
  onOpenNote,
  onNewNote,
}: NoteGalleryViewProps) {
  if (notes.length === 0) {
    return (
      <div className="ollin-paper-surface border p-8 text-center">
        <p className="text-sm" style={{ color: "var(--ollin-ink-muted)" }}>
          No notes to display in Gallery view.
        </p>
        <button
          type="button"
          onClick={onNewNote}
          className="mt-4 rounded-lg px-3.5 py-2 text-xs font-medium"
          style={{
            backgroundColor: "var(--ollin-accent)",
            color: "var(--ollin-accent-ink)",
          }}
        >
          Create a Note
        </button>
      </div>
    );
  }

  return (
    <div
      aria-label="Note gallery"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {notes.map((note) => {
        const excerpt = summarizeNoteBody(note);
        const notebookName = notebooks.find((nb) => nb.id === note.parent_notebook_id)?.name;
        const isSelected = note.id === selectedId;

        return (
          <button
            key={note.id}
            type="button"
            onClick={() => onOpenNote(note)}
            className="ollin-paper-surface group flex flex-col justify-between border p-4 text-left transition hover:shadow-md"
            style={{
              borderColor: isSelected ? "var(--ollin-accent)" : "var(--ollin-border)",
            }}
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <h3
                  className="line-clamp-2 text-base font-semibold"
                  style={{ fontFamily: "var(--ollin-font-display)", color: "var(--ollin-ink)" }}
                >
                  {note.title}
                </h3>
                {note.is_pinned && (
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: "var(--ollin-surface-muted)",
                      color: "var(--ollin-accent)",
                    }}
                  >
                    Pinned
                  </span>
                )}
              </div>

              <p
                className="line-clamp-3 text-xs leading-relaxed"
                style={{ color: "var(--ollin-ink-muted)" }}
              >
                {excerpt}
              </p>
            </div>

            <div className="mt-4 space-y-2">
              {note.tags && note.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {note.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: "var(--ollin-surface-muted)",
                        color: "var(--ollin-ink-muted)",
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              <div
                className="flex items-center justify-between border-t pt-2 text-[11px]"
                style={{
                  borderColor: "var(--ollin-border)",
                  color: "var(--ollin-ink-muted)",
                }}
              >
                <span className="truncate">
                  {notebookName ? `${notebookName} · ` : ""}
                  {note.space === "household" ? "Household" : "Private"}
                </span>
                <span className="shrink-0 tabular-nums">
                  {new Date(note.updated_at).toLocaleDateString()}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
