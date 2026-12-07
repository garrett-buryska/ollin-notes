import { useMemo } from "react";
import type { BacklinkItem, Note, NoteKind, NoteSpace, NoteVisibility, Notebook } from "./NotesView";

export interface NoteInspectorDraft {
  body: string;
  kind: NoteKind;
  space: NoteSpace;
  parentNotebookId: string;
  visibility: NoteVisibility;
  tags: string[];
}

interface NoteInspectorPaneProps {
  note: Note | null;
  draft: NoteInspectorDraft;
  notebooks: Notebook[];
  backlinks?: BacklinkItem[];
  onSelectBacklink?: (noteId: string) => void;
}

interface HeadingItem {
  level: number;
  text: string;
}

function extractHeadings(markdown: string): HeadingItem[] {
  const headings: HeadingItem[] = [];
  for (const line of markdown.split("\n")) {
    const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (match) {
      headings.push({ level: match[1].length, text: match[2].trim() });
    }
  }
  return headings;
}

function countWords(text: string): number {
  const cleaned = text.replace(/[#*_`>\-\[\]()]/g, " ").trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function NoteInspectorPane({
  note,
  draft,
  notebooks,
  backlinks = [],
  onSelectBacklink,
}: NoteInspectorPaneProps) {
  const { body, kind, space, parentNotebookId, visibility, tags } = draft;
  const headings = useMemo(() => extractHeadings(body), [body]);
  const words = useMemo(() => countWords(body), [body]);
  const readMinutes = Math.max(1, Math.ceil(words / 200));
  const notebookName = notebooks.find((nb) => nb.id === parentNotebookId)?.name ?? "None";

  return (
    <aside
      aria-label="Note inspector"
      className="ollin-paper-surface hidden lg:flex flex-col gap-4 border p-4 text-xs"
    >
      <div>
        <h2
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: "var(--ollin-ink-muted)" }}
        >
          Inspector
        </h2>
      </div>

      <div
        className="grid grid-cols-2 gap-2 border-t pt-3"
        style={{ borderColor: "var(--ollin-border)" }}
      >
        <div
          className="rounded-lg p-2"
          style={{ backgroundColor: "var(--ollin-surface-muted)" }}
        >
          <div style={{ color: "var(--ollin-ink-muted)" }}>Words</div>
          <div className="mt-0.5 text-sm font-semibold tabular-nums">{words}</div>
        </div>
        <div
          className="rounded-lg p-2"
          style={{ backgroundColor: "var(--ollin-surface-muted)" }}
        >
          <div style={{ color: "var(--ollin-ink-muted)" }}>Read time</div>
          <div className="mt-0.5 text-sm font-semibold tabular-nums">{readMinutes} min</div>
        </div>
      </div>

      <div className="space-y-1.5 border-t pt-3" style={{ borderColor: "var(--ollin-border)" }}>
        <h3
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ollin-ink-muted)" }}
        >
          Outline
        </h3>
        {headings.length === 0 ? (
          <p style={{ color: "var(--ollin-ink-muted)" }}>No headings yet</p>
        ) : (
          <ul className="space-y-1">
            {headings.map((h, idx) => (
              <li
                key={`${h.level}-${idx}-${h.text}`}
                className="truncate"
                style={{
                  paddingLeft: `${(h.level - 1) * 10}px`,
                  color: "var(--ollin-ink)",
                }}
              >
                {h.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1.5 border-t pt-3" style={{ borderColor: "var(--ollin-border)" }}>
        <h3
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ollin-ink-muted)" }}
        >
          Details
        </h3>
        <dl className="space-y-1">
          <div className="flex justify-between gap-2">
            <dt style={{ color: "var(--ollin-ink-muted)" }}>Kind</dt>
            <dd className="capitalize">{kind}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt style={{ color: "var(--ollin-ink-muted)" }}>Space</dt>
            <dd className="capitalize">{space}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt style={{ color: "var(--ollin-ink-muted)" }}>Notebook</dt>
            <dd className="truncate">{notebookName}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt style={{ color: "var(--ollin-ink-muted)" }}>Visibility</dt>
            <dd>{visibility.replace("_", " ")}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt style={{ color: "var(--ollin-ink-muted)" }}>Tags</dt>
            <dd>{tags.length}</dd>
          </div>
          {note?.updated_at && (
            <div className="flex justify-between gap-2">
              <dt style={{ color: "var(--ollin-ink-muted)" }}>Updated</dt>
              <dd>{new Date(note.updated_at).toLocaleDateString()}</dd>
            </div>
          )}
        </dl>
      </div>

      <div className="space-y-1.5 border-t pt-3" style={{ borderColor: "var(--ollin-border)" }}>
        <h3
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ollin-ink-muted)" }}
        >
          Backlinks ({backlinks.length})
        </h3>
        {backlinks.length === 0 ? (
          <p style={{ color: "var(--ollin-ink-muted)" }}>No backlinks yet</p>
        ) : (
          <ul className="space-y-1.5">
            {backlinks.map((bl) => (
              <li key={bl.id}>
                <button
                  type="button"
                  onClick={() => onSelectBacklink?.(bl.id)}
                  className="w-full rounded-lg p-2 text-left transition-colors hover:opacity-80"
                  style={{
                    backgroundColor: "var(--ollin-surface-muted)",
                    color: "var(--ollin-ink)",
                  }}
                >
                  <div className="truncate font-medium">{bl.title}</div>
                  {bl.snippet && (
                    <div
                      className="mt-0.5 line-clamp-2 text-[11px]"
                      style={{ color: "var(--ollin-ink-muted)" }}
                    >
                      {bl.snippet}
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
