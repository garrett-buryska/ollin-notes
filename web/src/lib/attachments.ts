export type MediaKind = "image" | "pdf" | "video" | "audio" | "file";

export interface Attachment {
  id: string;
  note_id: string;
  owner_id: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  created_at: string;
}

export function attachmentUrl(id: string): string {
  return `/api/attachments/${encodeURIComponent(id)}`;
}

export function extractAttachmentId(url: string): string | null {
  const match = /^\/api\/attachments\/([^/?#]+)/.exec(url.trim());
  return match ? decodeURIComponent(match[1]) : null;
}

export function classifyMimeType(mimeType: string, filename = ""): MediaKind {
  const mime = mimeType.toLowerCase().trim();
  const lowerName = filename.toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(lowerName)) {
    return "image";
  }
  if (mime === "application/pdf" || lowerName.endsWith(".pdf")) {
    return "pdf";
  }
  if (mime.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(lowerName)) {
    return "video";
  }
  if (mime.startsWith("audio/") || /\.(mp3|wav|ogg|webm|m4a|aac|flac)$/i.test(lowerName)) {
    return "audio";
  }
  return "file";
}

export async function uploadAttachment(
  noteId: string,
  file: Blob,
  filename?: string,
): Promise<Attachment> {
  const form = new FormData();
  form.append("note_id", noteId);
  const resolvedName =
    filename || (file instanceof File && file.name ? file.name : "attachment");
  form.append("file", file, resolvedName);

  const res = await fetch("/api/attachments", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let message = `Upload failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }
  const data = (await res.json()) as { attachment: Attachment };
  return data.attachment;
}

export async function deleteAttachment(id: string): Promise<void> {
  const res = await fetch(attachmentUrl(id), { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    let message = `Delete failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }
}
