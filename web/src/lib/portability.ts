import type { Note, NoteSpace, Notebook } from "../components/NotesView";

export interface ImportResult {
  notes: Note[];
  notebooks: Notebook[];
  attachments_count: number;
}

export async function importNotesFile(
  file: File,
  space: NoteSpace,
  parentNotebookId?: string,
): Promise<ImportResult> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("space", space);
  if (parentNotebookId) {
    formData.append("parent_notebook_id", parentNotebookId);
  }

  const res = await fetch("/api/import", {
    method: "POST",
    body: formData,
  });
  const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Import failed");
  }
  return {
    notes: Array.isArray(data.notes) ? data.notes : [],
    notebooks: Array.isArray(data.notebooks) ? data.notebooks : [],
    attachments_count: typeof data.attachments_count === "number" ? data.attachments_count : 0,
  };
}

export function exportNoteUrl(noteId: string, format: "md" | "zip" | "html"): string {
  return `/api/notes/${encodeURIComponent(noteId)}/export?format=${format}`;
}

export function exportNotebookUrl(notebookId: string, format: "zip" | "html"): string {
  return `/api/notebooks/${encodeURIComponent(notebookId)}/export?format=${format}`;
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = /filename="([^"]+)"/i.exec(header);
  if (match && match[1]) {
    return match[1];
  }
  return fallback;
}

export async function triggerExportDownload(url: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Export failed");
  }
  const blob = await res.blob();
  const filename = parseFilenameFromDisposition(
    res.headers.get("Content-Disposition"),
    fallbackFilename,
  );
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
