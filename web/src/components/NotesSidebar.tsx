import { useState, type FormEvent } from "react";
import type { Note, NoteSpace, NoteVisibility, Notebook } from "./NotesView";

const VISIBILITY_LABELS: Record<NoteVisibility, string> = {
  private: "Private",
  household_view: "Household View",
  household_edit: "Household Edit",
};

interface NotesSidebarProps {
  notes: Note[];
  notebooks: Notebook[];
  selectedId: string | null;
  isCreating: boolean;
  currentMemberId?: string;
  currentMemberRole?: "admin" | "member";
  searchInput: string;
  activeQuery: string;
  activeTag: string;
  availableTags: string[];
  onSearchInputChange: (val: string) => void;
  onSearchSubmit: (e: FormEvent) => void;
  onTagFilter: (tag: string) => void;
  onClearFilters: () => void;
  onSelectNote: (note: Note) => void;
  onChangeNoteVisibility: (noteId: string, visibility: NoteVisibility) => Promise<void>;
  onCreateNotebook: (name: string, space: NoteSpace, parentId?: string) => Promise<void>;
  onRenameNotebook: (id: string, name: string) => Promise<void>;
  onDeleteNotebook: (id: string) => Promise<void>;
  onExportNotebook?: (notebook: Notebook, format: "zip" | "html") => void;
}

interface TagTreeNode {
  name: string;
  fullPath: string;
  children: TagTreeNode[];
}

function buildTagTree(tags: string[]): TagTreeNode[] {
  const rootMap = new Map<string, TagTreeNode>();

  function getOrCreate(map: Map<string, TagTreeNode>, name: string, fullPath: string): TagTreeNode {
    let existing = map.get(name);
    if (!existing) {
      existing = { name, fullPath, children: [] };
      map.set(name, existing);
    }
    return existing;
  }

  for (const raw of tags) {
    const parts = raw.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let currentMap = rootMap;
    let prefix = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      prefix = prefix ? `${prefix}/${part}` : part;
      const node = getOrCreate(currentMap, part, prefix);
      if (i < parts.length - 1) {
        const childMap = new Map<string, TagTreeNode>();
        for (const c of node.children) {
          childMap.set(c.name, c);
        }
        const nextPart = parts[i + 1];
        const nextPrefix = `${prefix}/${nextPart}`;
        const childNode = getOrCreate(childMap, nextPart, nextPrefix);
        node.children = Array.from(childMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name),
        );
        currentMap = new Map<string, TagTreeNode>([[nextPart, childNode]]);
      }
    }
  }

  return Array.from(rootMap.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function NotesSidebar({
  notes,
  notebooks,
  selectedId,
  isCreating,
  currentMemberId,
  currentMemberRole,
  searchInput,
  activeQuery,
  activeTag,
  availableTags,
  onSearchInputChange,
  onSearchSubmit,
  onTagFilter,
  onClearFilters,
  onSelectNote,
  onChangeNoteVisibility,
  onCreateNotebook,
  onRenameNotebook,
  onDeleteNotebook,
  onExportNotebook,
}: NotesSidebarProps) {
  const [collapsedNotebooks, setCollapsedNotebooks] = useState<Record<string, boolean>>({});
  const [exportMenuNotebookId, setExportMenuNotebookId] = useState<string | null>(null);
  const [collapsedTags, setCollapsedTags] = useState<Record<string, boolean>>({});
  const [creatingNotebookTarget, setCreatingNotebookTarget] = useState<{
    space: NoteSpace;
    parentId?: string;
  } | null>(null);
  const [newNotebookName, setNewNotebookName] = useState("");
  const [renamingNotebookId, setRenamingNotebookId] = useState<string | null>(null);
  const [renameNotebookValue, setRenameNotebookValue] = useState("");

  function toggleCollapse(id: string) {
    setCollapsedNotebooks((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function canDeleteNotebook(nb: Notebook): boolean {
    if (!currentMemberId || nb.owner_id === currentMemberId) return true;
    return nb.space === "household" && currentMemberRole === "admin";
  }

  function canChangeNoteVisibility(n: Note): boolean {
    if (!currentMemberId || n.owner_id === currentMemberId) return true;
    return currentMemberRole === "admin" && n.visibility === "household_edit";
  }

  function renderCreateNotebookForm(className: string) {
    return (
      <form onSubmit={handleCreateSubmit} className={className}>
        <input
          type="text"
          aria-label="Notebook name"
          placeholder="Notebook name…"
          value={newNotebookName}
          onChange={(e) => setNewNotebookName(e.target.value)}
          autoFocus
          className="w-full rounded border border-stone-300 px-2 py-1 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
        />
      </form>
    );
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = newNotebookName.trim();
    if (!trimmed || !creatingNotebookTarget) return;
    await onCreateNotebook(trimmed, creatingNotebookTarget.space, creatingNotebookTarget.parentId);
    setNewNotebookName("");
    setCreatingNotebookTarget(null);
  }

  async function handleRenameSubmit(e: FormEvent, id: string) {
    e.preventDefault();
    const trimmed = renameNotebookValue.trim();
    if (!trimmed) return;
    await onRenameNotebook(id, trimmed);
    setRenamingNotebookId(null);
    setRenameNotebookValue("");
  }

  function renderNoteButton(n: Note) {
    const active = !isCreating && n.id === selectedId;
    const canManageVis = canChangeNoteVisibility(n);
    return (
      <li key={n.id} className="space-y-0.5">
        <button
          type="button"
          onClick={() => onSelectNote(n)}
          className={`w-full rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${
            active ? "bg-stone-900 font-medium text-white" : "text-stone-700 hover:bg-stone-100"
          }`}
        >
          <span className="flex items-center justify-between gap-1.5">
            <span className="truncate">{n.title}</span>
            {n.kind && n.kind !== "document" && (
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase ${
                  active ? "bg-stone-700 text-stone-200" : "bg-stone-100 text-stone-600"
                }`}
              >
                {n.kind}
              </span>
            )}
          </span>
          <span
            className={`mt-0.5 flex items-center gap-1.5 text-[11px] ${
              active ? "text-stone-300" : "text-stone-400"
            }`}
          >
            <span>{VISIBILITY_LABELS[n.visibility]}</span>
            {n.owner_username && n.visibility !== "private" && <span>· {n.owner_username}</span>}
          </span>
        </button>
        {canManageVis && (
          <div className="px-2.5">
            <select
              aria-label={`Visibility for ${n.title}`}
              value={n.visibility}
              onChange={(e) => onChangeNoteVisibility(n.id, e.target.value as NoteVisibility)}
              className="w-full rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] text-stone-600 focus:border-stone-900 focus:outline-none"
            >
              <option value="private">Private</option>
              <option value="household_view">Household View</option>
              <option value="household_edit">Household Edit</option>
            </select>
          </div>
        )}
      </li>
    );
  }

  function renderNotebookTree(space: NoteSpace, parentId: string | undefined, depth: number) {
    const children = notebooks.filter(
      (nb) => nb.space === space && (nb.parent_id || undefined) === parentId,
    );
    if (children.length === 0) return null;

    return (
      <ul className={`space-y-1 ${depth > 0 ? "ml-3 border-l border-stone-200 pl-2" : ""}`}>
        {children.map((nb) => {
          const isCollapsed = !!collapsedNotebooks[nb.id];
          const nbNotes = notes.filter((n) => n.parent_notebook_id === nb.id);
          const isRenaming = renamingNotebookId === nb.id;

          return (
            <li key={nb.id} className="space-y-1">
              <div className="group flex items-center justify-between gap-1 rounded-md px-1 py-1 text-xs text-stone-700 hover:bg-stone-50">
                <div className="flex min-w-0 flex-1 items-center gap-1">
                  <button
                    type="button"
                    aria-label={isCollapsed ? `Expand notebook ${nb.name}` : `Collapse notebook ${nb.name}`}
                    onClick={() => toggleCollapse(nb.id)}
                    className="shrink-0 rounded px-1 text-[10px] text-stone-500 hover:bg-stone-200"
                  >
                    {isCollapsed ? "▸" : "▾"}
                  </button>

                  {isRenaming ? (
                    <form onSubmit={(e) => handleRenameSubmit(e, nb.id)} className="flex-1">
                      <input
                        type="text"
                        aria-label="Rename notebook"
                        value={renameNotebookValue}
                        onChange={(e) => setRenameNotebookValue(e.target.value)}
                        autoFocus
                        className="w-full rounded border border-stone-300 px-1.5 py-0.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
                      />
                    </form>
                  ) : (
                    <span className="truncate font-medium text-stone-800">{nb.name}</span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`New notebook in ${nb.name}`}
                    onClick={() => {
                      setCreatingNotebookTarget({ space, parentId: nb.id });
                      setNewNotebookName("");
                    }}
                    className="rounded px-1 text-[11px] text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    aria-label={`Rename notebook ${nb.name}`}
                    onClick={() => {
                      setRenamingNotebookId(nb.id);
                      setRenameNotebookValue(nb.name);
                    }}
                    className="rounded px-1 text-[10px] text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                  >
                    ✎
                  </button>
                  {onExportNotebook && (
                    <div className="relative">
                      <button
                        type="button"
                        aria-label={`Export notebook ${nb.name}`}
                        onClick={() =>
                          setExportMenuNotebookId((prev) => (prev === nb.id ? null : nb.id))
                        }
                        className="rounded px-1 text-[10px] text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                      >
                        ⤓
                      </button>
                      {exportMenuNotebookId === nb.id && (
                        <div className="absolute right-0 z-20 mt-1 w-28 rounded-md border border-stone-200 bg-white py-1 shadow-lg">
                          <button
                            type="button"
                            onClick={() => {
                              setExportMenuNotebookId(null);
                              onExportNotebook(nb, "zip");
                            }}
                            className="block w-full px-2.5 py-1 text-left text-[11px] text-stone-700 hover:bg-stone-100"
                          >
                            Export .zip
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setExportMenuNotebookId(null);
                              onExportNotebook(nb, "html");
                            }}
                            className="block w-full px-2.5 py-1 text-left text-[11px] text-stone-700 hover:bg-stone-100"
                          >
                            Export .html
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {canDeleteNotebook(nb) && (
                    <button
                      type="button"
                      aria-label={`Delete notebook ${nb.name}`}
                      onClick={() => onDeleteNotebook(nb.id)}
                      className="rounded px-1 text-[10px] text-stone-500 hover:bg-red-100 hover:text-red-700"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {creatingNotebookTarget?.space === space &&
                creatingNotebookTarget.parentId === nb.id &&
                renderCreateNotebookForm("ml-4 flex gap-1")}

              {!isCollapsed && (
                <>
                  {renderNotebookTree(space, nb.id, depth + 1)}
                  {nbNotes.length > 0 && (
                    <ul className="ml-3 space-y-1 border-l border-stone-200 pl-2">
                      {nbNotes.map(renderNoteButton)}
                    </ul>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  function renderSpaceSection(space: NoteSpace, label: string) {
    const spaceNotes = notes.filter(
      (n) => (n.space ?? "private") === space && !n.parent_notebook_id,
    );
    const spaceNotebooks = notebooks.filter((nb) => nb.space === space);

    return (
      <div className="space-y-1.5 border-t border-stone-100 pt-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
            {label}
          </span>
          <button
            type="button"
            aria-label={`New ${space === "private" ? "Private" : "Household"} notebook`}
            onClick={() => {
              setCreatingNotebookTarget({ space });
              setNewNotebookName("");
            }}
            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
          >
            + Notebook
          </button>
        </div>

        {creatingNotebookTarget?.space === space &&
          !creatingNotebookTarget.parentId &&
          renderCreateNotebookForm("px-1")}

        {renderNotebookTree(space, undefined, 0)}

        {spaceNotes.length > 0 && <ul className="space-y-1">{spaceNotes.map(renderNoteButton)}</ul>}

        {spaceNotebooks.length === 0 && spaceNotes.length === 0 && (
          <p className="px-2 py-1 text-[11px] text-stone-400">Empty</p>
        )}
      </div>
    );
  }

  const pinnedNotes = notes.filter((n) => n.is_pinned);

  return (
    <aside className="space-y-3 rounded-2xl border border-stone-200 bg-white p-3">
      <form onSubmit={onSearchSubmit} className="flex gap-1.5">
        <input
          type="search"
          aria-label="Search notes"
          placeholder="Search notes…"
          value={searchInput}
          onChange={(e) => onSearchInputChange(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
        >
          Search
        </button>
      </form>

      {(activeQuery || activeTag) && (
        <div className="flex items-center justify-between px-1 text-[11px] text-stone-500">
          <span>Filtered</span>
          <button
            type="button"
            onClick={onClearFilters}
            className="font-medium text-stone-700 underline hover:text-stone-900"
          >
            Clear filters
          </button>
        </div>
      )}

      {availableTags.length > 0 && (
        <div className="space-y-1 border-t border-stone-100 pt-2">
          <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
            Tags
          </span>
          <TagTreeList
            nodes={buildTagTree(availableTags)}
            activeTag={activeTag}
            collapsedTags={collapsedTags}
            onToggleTag={(path) =>
              setCollapsedTags((prev) => ({ ...prev, [path]: !prev[path] }))
            }
            onTagFilter={onTagFilter}
            depth={0}
          />
        </div>
      )}

      {pinnedNotes.length > 0 && (
        <div className="space-y-1 border-t border-stone-100 pt-2">
          <span className="px-1 text-[11px] font-semibold uppercase tracking-wider text-stone-500">
            Pinned
          </span>
          <ul className="space-y-1">{pinnedNotes.map(renderNoteButton)}</ul>
        </div>
      )}

      {notes.length === 0 && notebooks.length === 0 ? (
        <p className="px-2 py-2 text-xs text-stone-500">
          {activeQuery || activeTag
            ? "No notes match your search or tag filter."
            : "No notes yet. Create your first note."}
        </p>
      ) : null}

      {renderSpaceSection("private", "Private Space")}
      {renderSpaceSection("household", "Household Space")}
    </aside>
  );
}

function TagTreeList({
  nodes,
  activeTag,
  collapsedTags,
  onToggleTag,
  onTagFilter,
  depth,
}: {
  nodes: TagTreeNode[];
  activeTag: string;
  collapsedTags: Record<string, boolean>;
  onToggleTag: (fullPath: string) => void;
  onTagFilter: (tag: string) => void;
  depth: number;
}) {
  if (nodes.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0;
        const isCollapsed = Boolean(collapsedTags[node.fullPath]);
        const selected = activeTag === node.fullPath;
        return (
          <li key={node.fullPath}>
            <div
              className="flex items-center gap-1"
              style={{ paddingLeft: `${depth * 12}px` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  aria-label={isCollapsed ? `Expand tag ${node.fullPath}` : `Collapse tag ${node.fullPath}`}
                  onClick={() => onToggleTag(node.fullPath)}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] text-stone-500 hover:bg-stone-100"
                >
                  {isCollapsed ? "▸" : "▾"}
                </button>
              ) : (
                <span className="h-4 w-4 shrink-0" />
              )}
              <button
                type="button"
                aria-label={`Filter by tag ${node.fullPath}`}
                onClick={() => onTagFilter(node.fullPath)}
                className={`truncate rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  selected
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                }`}
              >
                #{node.name}
              </button>
            </div>
            {hasChildren && !isCollapsed && (
              <TagTreeList
                nodes={node.children}
                activeTag={activeTag}
                collapsedTags={collapsedTags}
                onToggleTag={onToggleTag}
                onTagFilter={onTagFilter}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
