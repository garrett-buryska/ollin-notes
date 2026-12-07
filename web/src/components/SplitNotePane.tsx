import { useEffect, useState } from "react";
import { DEFAULT_APPEARANCE, type AppearanceProfile } from "../lib/appearance";
import { CanvasEditor } from "./CanvasEditor";
import { NoteEditor } from "./NoteEditor";
import type { Note } from "./NotesView";

interface SplitNotePaneProps {
  note: Note;
  allNotes: Note[];
  currentMemberId?: string;
  appearance?: AppearanceProfile;
  onChangeSplitNote: (noteId: string) => void;
  onCloseSplit: () => void;
  onNoteUpdated: (note: Note) => void;
}

export function SplitNotePane({
  note,
  allNotes,
  currentMemberId,
  appearance = DEFAULT_APPEARANCE,
  onChangeSplitNote,
  onCloseSplit,
  onNoteUpdated,
}: SplitNotePaneProps) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setTitle(note.title);
    setBody(note.body);
    setError(null);
    setStatus(null);
  }, [note.id, note.title, note.body]);

  const isOwner = !currentMemberId || note.owner_id === currentMemberId;
  const canEdit = isOwner || note.visibility === "household_edit";

  async function handleSave() {
    if (!canEdit) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Title is required");
      return;
    }
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch(`/api/notes/${note.id}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmed,
          body,
          kind: note.kind ?? "document",
          space: note.space ?? "private",
          parent_notebook_id: note.parent_notebook_id ?? "",
          tags: note.tags ?? [],
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "Failed to save split note");
        return;
      }
      const data = (await res.json()) as { note: Note };
      onNoteUpdated(data.note);
      setStatus("Saved");
    } catch {
      setError("Unable to reach server");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-label="Split pane"
      className="ollin-paper-surface flex flex-col gap-3 border p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--ollin-ink-muted)" }}
          >
            Split Pane
          </span>
          <select
            aria-label="Split pane note"
            value={note.id}
            onChange={(e) => onChangeSplitNote(e.target.value)}
            className="rounded-lg border px-2 py-1 text-xs"
          >
            {allNotes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          aria-label="Close split pane"
          onClick={onCloseSplit}
          className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
          style={{
            borderColor: "var(--ollin-border)",
            color: "var(--ollin-ink)",
          }}
        >
          Close Split
        </button>
      </div>

      <input
        type="text"
        aria-label="Split note title"
        value={title}
        readOnly={!canEdit}
        onChange={(e) => setTitle(e.target.value)}
        className="w-full rounded-lg border px-3 py-2 text-base font-medium focus:outline-none"
      />

      {note.kind === "canvas" ? (
        <CanvasEditor
          value={body}
          onChange={setBody}
          readOnly={!canEdit}
          noteId={note.id}
          appearance={appearance}
          availableNotes={allNotes}
          onOpenNote={onChangeSplitNote}
        />
      ) : (
        <NoteEditor value={body} onChange={setBody} readOnly={!canEdit} noteId={note?.id} />
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          {status}
        </p>
      )}

      {canEdit && (
        <div className="flex justify-end">
          <button
            type="button"
            aria-label="Save split note"
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{
              backgroundColor: "var(--ollin-accent)",
              color: "var(--ollin-accent-ink)",
            }}
          >
            {saving ? "Saving…" : "Save Split"}
          </button>
        </div>
      )}
    </section>
  );
}
