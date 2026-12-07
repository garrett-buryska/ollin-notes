import { useEffect, useState } from "react";

export type NoteVersion = {
  id: string;
  note_id: string;
  title: string;
  body: string;
  kind: string;
  tags: string[];
  edited_by: string;
  edited_by_username?: string;
  created_at: string;
};

type VersionHistoryDrawerProps = {
  noteId: string;
  canEdit: boolean;
  onClose: () => void;
  onRestored: (note: unknown) => void;
};

export function VersionHistoryDrawer({
  noteId,
  canEdit,
  onClose,
  onRestored,
}: VersionHistoryDrawerProps) {
  const [versions, setVersions] = useState<NoteVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/notes/${noteId}/versions`, {
          credentials: "same-origin",
        });
        if (!res.ok) {
          throw new Error("Failed to load version history");
        }
        const data = (await res.json()) as { versions?: NoteVersion[] };
        if (!cancelled) {
          setVersions(data.versions ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load version history");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  async function handleRestore(versionId: string) {
    setRestoringId(versionId);
    setError(null);
    try {
      const res = await fetch(`/api/notes/${noteId}/versions/${versionId}/restore`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to restore version");
      }
      const data = (await res.json()) as { note: unknown };
      onRestored(data.note);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore version");
    } finally {
      setRestoringId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Version history"
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l shadow-xl"
      style={{
        backgroundColor: "var(--ollin-surface, #ffffff)",
        borderColor: "var(--ollin-border, #e7e5e4)",
        color: "var(--ollin-ink, #1c1917)",
      }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
      >
        <div>
          <h3 className="text-sm font-semibold">Version History</h3>
          <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
            Up to 50 recent snapshots
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close version history"
          className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
          style={{ borderColor: "var(--ollin-border, #d6d3d1)" }}
        >
          Close
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}
        {loading ? (
          <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
            Loading snapshots…
          </p>
        ) : versions.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
            No snapshots yet. Significant edits are saved automatically.
          </p>
        ) : (
          versions.map((v) => (
            <div
              key={v.id}
              className="rounded-xl border p-3 space-y-2"
              style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{v.title || "Untitled"}</p>
                  <p className="text-[11px]" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
                    {new Date(v.created_at).toLocaleString()}
                    {v.edited_by_username ? ` • ${v.edited_by_username}` : ""}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={restoringId !== null}
                    onClick={() => void handleRestore(v.id)}
                    className="shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80 disabled:opacity-50"
                    style={{
                      borderColor: "var(--ollin-border, #d6d3d1)",
                      backgroundColor: "var(--ollin-surface-muted, #f5f5f4)",
                    }}
                  >
                    {restoringId === v.id ? "Restoring…" : "Restore"}
                  </button>
                )}
              </div>
              {v.body && (
                <p
                  className="line-clamp-2 text-xs font-mono"
                  style={{ color: "var(--ollin-ink-muted, #78716c)" }}
                >
                  {v.body}
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
