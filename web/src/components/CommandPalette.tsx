import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  CURATED_THEMES,
  WORKSPACE_LAYOUTS,
  type ThemeId,
  type WorkspaceLayout,
} from "../lib/appearance";
import type { Note, NoteKind, NoteSpace, Notebook } from "./NotesView";

interface CommandPaletteProps {
  open: boolean;
  notes: Note[];
  notebooks: Notebook[];
  availableTags: string[];
  activeLayout: WorkspaceLayout;
  activeTheme: ThemeId;
  graphOpen: boolean;
  onClose: () => void;
  onSelectNote: (note: Note) => void;
  onSelectTag: (tag: string) => void;
  onNewNote: () => void;
  onOpenDailyNote: () => void;
  onToggleGraph: () => void;
  onSelectLayout: (layout: WorkspaceLayout) => void;
  onSelectTheme: (theme: Exclude<ThemeId, "custom">) => void;
}

type PaletteItem =
  | {
      id: string;
      category: "Note";
      title: string;
      subtitle: string;
      keywords: string;
      run: () => void;
    }
  | {
      id: string;
      category: "Notebook";
      title: string;
      subtitle: string;
      keywords: string;
      run: () => void;
    }
  | {
      id: string;
      category: "Tag";
      title: string;
      subtitle: string;
      keywords: string;
      run: () => void;
    }
  | {
      id: string;
      category: "Command";
      title: string;
      subtitle: string;
      keywords: string;
      run: () => void;
    };

export function CommandPalette({
  open,
  notes,
  notebooks,
  availableTags,
  activeLayout,
  activeTheme,
  graphOpen,
  onClose,
  onSelectNote,
  onSelectTag,
  onNewNote,
  onOpenDailyNote,
  onToggleGraph,
  onSelectLayout,
  onSelectTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [spaceFilter, setSpaceFilter] = useState<"" | NoteSpace>("");
  const [kindFilter, setKindFilter] = useState<"" | NoteKind>("");
  const [searchResults, setSearchResults] = useState<Note[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSpaceFilter("");
      setKindFilter("");
      setSearchResults(null);
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed && !spaceFilter && !kindFilter) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams();
        if (trimmed) params.set("q", trimmed);
        if (spaceFilter) params.set("space", spaceFilter);
        if (kindFilter) params.set("kind", kindFilter);
        const res = await fetch(`/api/notes/search?${params.toString()}`, {
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { notes?: Note[] };
          if (!controller.signal.aborted) {
            setSearchResults(data.notes ?? []);
          }
        }
      } catch {
        // Ignore abort/network errors in palette; local notes remain available.
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query, spaceFilter, kindFilter]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const notebookById = new Map(notebooks.map((nb) => [nb.id, nb]));

    const candidateNotes = searchResults ?? notes.filter((n) => {
      if (spaceFilter && (n.space ?? "private") !== spaceFilter) return false;
      if (kindFilter && (n.kind ?? "document") !== kindFilter) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        (n.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });

    const noteItems: PaletteItem[] = candidateNotes.slice(0, 10).map((note) => {
      const nb = note.parent_notebook_id ? notebookById.get(note.parent_notebook_id) : undefined;
      const parts = [
        note.kind ?? "document",
        note.space ?? "private",
        nb ? nb.name : undefined,
        ...(note.tags ?? []).map((t) => `#${t}`),
      ].filter(Boolean);
      return {
        id: `note-${note.id}`,
        category: "Note",
        title: note.title || "Untitled",
        subtitle: parts.join(" · "),
        keywords: `${note.title} ${parts.join(" ")}`.toLowerCase(),
        run: () => {
          onSelectNote(note);
          onClose();
        },
      };
    });

    const notebookItems: PaletteItem[] = notebooks
      .filter((nb) => {
        if (spaceFilter && nb.space !== spaceFilter) return false;
        if (!q) return false;
        return nb.name.toLowerCase().includes(q);
      })
      .slice(0, 5)
      .map((nb) => {
        const firstNote = notes.find((n) => n.parent_notebook_id === nb.id);
        return {
          id: `nb-${nb.id}`,
          category: "Notebook",
          title: nb.name,
          subtitle: `${nb.space} notebook`,
          keywords: nb.name.toLowerCase(),
          run: () => {
            if (firstNote) {
              onSelectNote(firstNote);
            }
            onClose();
          },
        };
      });

    const tagItems: PaletteItem[] = availableTags
      .filter((tag) => q && (`#${tag}`.includes(q) || tag.toLowerCase().includes(q)))
      .slice(0, 5)
      .map((tag) => ({
        id: `tag-${tag}`,
        category: "Tag",
        title: `#${tag}`,
        subtitle: "Filter notes by tag",
        keywords: `#${tag}`.toLowerCase(),
        run: () => {
          onSelectTag(tag);
          onClose();
        },
      }));

    const allCommands: PaletteItem[] = [
      {
        id: "cmd-new-note",
        category: "Command",
        title: "New Note",
        subtitle: "Create a new document note",
        keywords: "new note create document",
        run: () => {
          onNewNote();
          onClose();
        },
      },
      {
        id: "cmd-daily-note",
        category: "Command",
        title: "Open Daily Note",
        subtitle: "Open or create today's YYYY-MM-DD note (Cmd+D)",
        keywords: "daily note today journal cmd+d",
        run: () => {
          onOpenDailyNote();
          onClose();
        },
      },
      {
        id: "cmd-graph-view",
        category: "Command",
        title: graphOpen ? "Close Graph View" : "Open Graph View",
        subtitle: "Toggle Wiki-links & Tags knowledge graph",
        keywords: "graph view backlinks wiki links",
        run: () => {
          onToggleGraph();
          onClose();
        },
      },
      ...WORKSPACE_LAYOUTS.map((layout) => ({
        id: `cmd-layout-${layout.id}`,
        category: "Command" as const,
        title: `Switch Layout: ${layout.label}`,
        subtitle: activeLayout === layout.id ? "Active layout" : layout.description,
        keywords: `layout ${layout.label} ${layout.id} alt+${layout.shortcut}`.toLowerCase(),
        run: () => {
          onSelectLayout(layout.id);
          onClose();
        },
      })),
      ...CURATED_THEMES.map((theme) => ({
        id: `cmd-theme-${theme.id}`,
        category: "Command" as const,
        title: `Switch Theme: ${theme.name}`,
        subtitle: activeTheme === theme.id ? "Active theme" : theme.description,
        keywords: `theme appearance ${theme.name} ${theme.id}`.toLowerCase(),
        run: () => {
          onSelectTheme(theme.id);
          onClose();
        },
      })),
    ];
    const commandItems = allCommands.filter((cmd) => {
      if (!q) return true;
      return cmd.title.toLowerCase().includes(q) || cmd.keywords.includes(q);
    });

    // When a query is active, prioritize matching Notes/Commands cleanly; when empty, show Commands + recent Notes.
    return q
      ? [...noteItems, ...notebookItems, ...tagItems, ...commandItems]
      : [...commandItems.slice(0, 5), ...noteItems];
  }, [
    query,
    searchResults,
    notes,
    notebooks,
    availableTags,
    spaceFilter,
    kindFilter,
    activeLayout,
    activeTheme,
    graphOpen,
    onSelectNote,
    onSelectTag,
    onNewNote,
    onOpenDailyNote,
    onToggleGraph,
    onSelectLayout,
    onSelectTheme,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query]);

  if (!open) return null;

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (items.length === 0 ? 0 : (prev - 1 + items.length) % items.length));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) {
        target.run();
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-16 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ollin-surface)",
          borderColor: "var(--ollin-border)",
          color: "var(--ollin-ink)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 border-b px-4 py-3"
          style={{ borderColor: "var(--ollin-border)" }}
        >
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Command Palette"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={items[activeIndex]?.id}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search notes, #tags, notebooks, or run a command…"
            className="w-full bg-transparent text-sm outline-none"
            style={{ color: "var(--ollin-ink)" }}
          />
          {searching && (
            <span className="text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
              Searching…
            </span>
          )}
          <kbd
            className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
            style={{
              borderColor: "var(--ollin-border)",
              color: "var(--ollin-ink-muted)",
            }}
          >
            Esc
          </kbd>
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2 text-[11px]"
          style={{
            borderColor: "var(--ollin-border)",
            backgroundColor: "var(--ollin-surface-muted)",
          }}
        >
          <span style={{ color: "var(--ollin-ink-muted)" }}>Filters:</span>
          {(["", "private", "household"] as const).map((sp) => (
            <button
              key={`space-${sp || "all"}`}
              type="button"
              onClick={() => setSpaceFilter(sp)}
              className="rounded px-2 py-0.5 font-medium transition-colors"
              style={{
                backgroundColor: spaceFilter === sp ? "var(--ollin-accent)" : "transparent",
                color: spaceFilter === sp ? "var(--ollin-accent-ink)" : "var(--ollin-ink-muted)",
              }}
            >
              {sp === "" ? "All Spaces" : sp === "private" ? "Private" : "Household"}
            </button>
          ))}
          <span className="mx-1" style={{ color: "var(--ollin-border)" }}>
            |
          </span>
          {(["", "document", "database", "canvas"] as const).map((kd) => (
            <button
              key={`kind-${kd || "all"}`}
              type="button"
              onClick={() => setKindFilter(kd)}
              className="rounded px-2 py-0.5 font-medium capitalize transition-colors"
              style={{
                backgroundColor: kindFilter === kd ? "var(--ollin-accent)" : "transparent",
                color: kindFilter === kd ? "var(--ollin-accent-ink)" : "var(--ollin-ink-muted)",
              }}
            >
              {kd === "" ? "All Kinds" : kd}
            </button>
          ))}
        </div>

        <ul
          id="command-palette-listbox"
          role="listbox"
          className="max-h-80 overflow-y-auto p-2"
        >
          {items.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
              No matching notes, tags, or commands.
            </li>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <li
                  key={item.id}
                  id={item.id}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.run}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: selected ? "var(--ollin-surface-muted)" : "transparent",
                    color: "var(--ollin-ink)",
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{item.title}</div>
                    <div
                      className="truncate text-xs"
                      style={{ color: "var(--ollin-ink-muted)" }}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide"
                    style={{
                      backgroundColor: "var(--ollin-canvas)",
                      color: "var(--ollin-ink-muted)",
                    }}
                  >
                    {item.category}
                  </span>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
