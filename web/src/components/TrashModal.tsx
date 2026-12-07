import { useEffect, useState } from "react";

type TrashedNote = {
  id: string;
  title: string;
  kind?: string;
  space?: string;
  deleted_at?: string;
};

type TrashedNotebook = {
  id: string;
  name: string;
  space: string;
  deleted_at?: string;
};

type TrashModalProps = {
  onClose: () => void;
  onRestoredNote: (note: unknown) => void;
  onRestoredNotebook: (notebook: unknown) => void;
};

export function TrashModal({
  onClose,
  onRestoredNote,
  onRestoredNotebook,
}: TrashModalProps) {
  const [notes, setNotes] = useState<TrashedNote[]>([]);
  const [notebooks, setNotebooks] = useState<TrashedNotebook[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/trash", { credentials: "same-origin" });
        if (!res.ok) {
          throw new Error("Failed to load trash");
        }
        const data = (await res.json()) as {
          notes?: TrashedNote[];
          notebooks?: TrashedNotebook[];
        };
        if (!cancelled) {
          setNotes(data.notes ?? []);
          setNotebooks(data.notebooks ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load trash");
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
  }, []);

  async function handleRestoreNote(item: TrashedNote) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/trash/notes/${item.id}/restore`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to restore note");
      }
      const data = (await res.json()) as { note: unknown };
      setNotes((prev) => prev.filter((n) => n.id !== item.id));
      onRestoredNote(data.note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore note");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePurgeNote(item: TrashedNote) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/trash/notes/${item.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to purge note");
      }
      setNotes((prev) => prev.filter((n) => n.id !== item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to purge note");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRestoreNotebook(item: TrashedNotebook) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/trash/notebooks/${item.id}/restore`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to restore notebook");
      }
      const data = (await res.json()) as { notebook: unknown };
      setNotebooks((prev) => prev.filter((nb) => nb.id !== item.id));
      onRestoredNotebook(data.notebook);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore notebook");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePurgeNotebook(item: TrashedNotebook) {
    setBusyId(item.id);
    setError(null);
    try {
      const res = await fetch(`/api/trash/notebooks/${item.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to purge notebook");
      }
      setNotebooks((prev) => prev.filter((nb) => nb.id !== item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to purge notebook");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Trash"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border shadow-xl"
        style={{
          backgroundColor: "var(--ollin-surface, #ffffff)",
          borderColor: "var(--ollin-border, #e7e5e4)",
          color: "var(--ollin-ink, #1c1917)",
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
        >
          <div>
            <h3 className="text-base font-semibold">Trash</h3>
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              Deleted items are kept for 30 days before automatic purge
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close trash"
            className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
            style={{ borderColor: "var(--ollin-border, #d6d3d1)" }}
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
          {loading ? (
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              Loading trash…
            </p>
          ) : notes.length === 0 && notebooks.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              Trash is empty.
            </p>
          ) : (
            <>
              {notes.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Notes
                  </h4>
                  {notes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-center justify-between gap-3 rounded-xl border p-3"
                      style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{n.title || "Untitled"}</p>
                        {n.deleted_at && (
                          <p className="text-[11px]" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
                            Deleted {new Date(n.deleted_at).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-label={`Restore note ${n.title || "Untitled"}`}
                          onClick={() => void handleRestoreNote(n)}
                          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-label={`Purge note ${n.title || "Untitled"}`}
                          onClick={() => void handlePurgeNote(n)}
                          className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {notebooks.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Notebooks
                  </h4>
                  {notebooks.map((nb) => (
                    <div
                      key={nb.id}
                      className="flex items-center justify-between gap-3 rounded-xl border p-3"
                      style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{nb.name}</p>
                        {nb.deleted_at && (
                          <p className="text-[11px]" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
                            Deleted {new Date(nb.deleted_at).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-label={`Restore notebook ${nb.name}`}
                          onClick={() => void handleRestoreNotebook(nb)}
                          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          aria-label={`Purge notebook ${nb.name}`}
                          onClick={() => void handlePurgeNotebook(nb)}
                          className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
