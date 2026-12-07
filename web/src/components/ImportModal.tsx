import { useState, type FormEvent } from "react";
import { importNotesFile, type ImportResult } from "../lib/portability";
import type { NoteSpace, Notebook } from "./NotesView";

interface ImportModalProps {
  open: boolean;
  notebooks: Notebook[];
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}

export function ImportModal({ open, notebooks, onClose, onImported }: ImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [space, setSpace] = useState<NoteSpace>("private");
  const [parentNotebookId, setParentNotebookId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const spaceNotebooks = notebooks.filter((nb) => nb.space === space);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await importNotesFile(file, space, parentNotebookId || undefined);
      onImported(result);
      setFile(null);
      setParentNotebookId("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import file");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Notes"
      className="ollin-no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div
        className="w-full max-w-md rounded-xl border p-5 shadow-xl"
        style={{
          backgroundColor: "var(--ollin-surface)",
          borderColor: "var(--ollin-border)",
          color: "var(--ollin-ink)",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Import Markdown or Obsidian Vault</h2>
          <button
            type="button"
            aria-label="Close import modal"
            onClick={onClose}
            className="rounded px-2 py-1 text-sm opacity-70 hover:opacity-100"
          >
            ×
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="ollin-import-file" className="mb-1 block text-xs font-medium">
              Select <code>.md</code> or Obsidian <code>.zip</code> file
            </label>
            <input
              id="ollin-import-file"
              type="file"
              accept=".md,.markdown,.zip"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-lg border px-3 py-2 text-xs"
              style={{ borderColor: "var(--ollin-border)" }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ollin-import-space" className="mb-1 block text-xs font-medium">
                Target Space
              </label>
              <select
                id="ollin-import-space"
                value={space}
                onChange={(e) => {
                  setSpace(e.target.value as NoteSpace);
                  setParentNotebookId("");
                }}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: "var(--ollin-border)",
                  backgroundColor: "var(--ollin-surface)",
                }}
              >
                <option value="private">Private</option>
                <option value="household">Household</option>
              </select>
            </div>

            <div>
              <label htmlFor="ollin-import-notebook" className="mb-1 block text-xs font-medium">
                Parent Notebook
              </label>
              <select
                id="ollin-import-notebook"
                value={parentNotebookId}
                onChange={(e) => setParentNotebookId(e.target.value)}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: "var(--ollin-border)",
                  backgroundColor: "var(--ollin-surface)",
                }}
              >
                <option value="">Root of Space</option>
                {spaceNotebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-3 py-1.5 text-xs font-medium"
              style={{ borderColor: "var(--ollin-border)" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || submitting}
              className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                backgroundColor: "var(--ollin-accent)",
                color: "var(--ollin-accent-ink)",
              }}
            >
              {submitting ? "Importing..." : "Import"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
