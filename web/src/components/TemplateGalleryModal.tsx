import { useEffect, useState } from "react";

type TemplateNote = {
  id: string;
  title: string;
  body: string;
  kind?: string;
  space?: string;
  tags?: string[];
};

type TemplateNotebook = {
  id: string;
  name: string;
  space: string;
};

type TemplateGalleryModalProps = {
  notebooks: TemplateNotebook[];
  onClose: () => void;
  onInstantiated: (note: unknown) => void;
};

export function TemplateGalleryModal({
  notebooks,
  onClose,
  onInstantiated,
}: TemplateGalleryModalProps) {
  const [templates, setTemplates] = useState<TemplateNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [targetNotebookId, setTargetNotebookId] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [usingId, setUsingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/notes?is_template=true", {
          credentials: "same-origin",
        });
        if (!res.ok) {
          throw new Error("Failed to load templates");
        }
        const data = (await res.json()) as { notes?: TemplateNote[] };
        if (!cancelled) {
          setTemplates(data.notes ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load templates");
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

  async function handleInstantiate(tpl: TemplateNote) {
    setUsingId(tpl.id);
    setError(null);
    try {
      const selectedNotebook = notebooks.find((nb) => nb.id === targetNotebookId);
      const res = await fetch(`/api/templates/${tpl.id}/instantiate`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: customTitle.trim() || tpl.title,
          space: selectedNotebook ? selectedNotebook.space : "private",
          parent_notebook_id: targetNotebookId || undefined,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || "Failed to instantiate template");
      }
      const data = (await res.json()) as { note: unknown };
      onInstantiated(data.note);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to instantiate template");
    } finally {
      setUsingId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Template gallery"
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
            <h3 className="text-base font-semibold">Template Gallery</h3>
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              Start a new Note from any saved Template
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close template gallery"
            className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
            style={{ borderColor: "var(--ollin-border, #d6d3d1)" }}
          >
            Close
          </button>
        </div>

        <div
          className="grid gap-3 border-b px-5 py-3 sm:grid-cols-2"
          style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
        >
          <label className="block space-y-1 text-xs">
            <span className="font-medium">New note title (optional)</span>
            <input
              type="text"
              aria-label="New note title"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Defaults to template title…"
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium">Target notebook</span>
            <select
              aria-label="Target notebook"
              value={targetNotebookId}
              onChange={(e) => setTargetNotebookId(e.target.value)}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
            >
              <option value="">Unfiled (Private)</option>
              {notebooks.map((nb) => (
                <option key={nb.id} value={nb.id}>
                  {nb.name} ({nb.space})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
          {loading ? (
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              Loading templates…
            </p>
          ) : templates.length === 0 ? (
            <p className="text-xs" style={{ color: "var(--ollin-ink-muted, #78716c)" }}>
              No templates yet. Open any Note and click “Save as Template” to add one.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-xl border p-3.5 space-y-2.5"
                  style={{ borderColor: "var(--ollin-border, #e7e5e4)" }}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium">{tpl.title || "Untitled"}</p>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-stone-600">
                        {tpl.kind || "document"}
                      </span>
                    </div>
                    {tpl.body && (
                      <p
                        className="line-clamp-2 text-xs"
                        style={{ color: "var(--ollin-ink-muted, #78716c)" }}
                      >
                        {tpl.body}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={usingId !== null}
                    onClick={() => void handleInstantiate(tpl)}
                    className="w-full rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                  >
                    {usingId === tpl.id ? "Creating…" : "Use Template"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
