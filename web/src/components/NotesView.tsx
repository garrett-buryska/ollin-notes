import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE,
  getWorkspaceLayoutMeta,
  loadAppearanceFromStorage,
  saveAppearanceToServer,
  saveAppearanceToStorage,
  WORKSPACE_LAYOUTS,
  type AppearanceProfile,
  type LayoutState,
  type ThemeId,
  type WorkspaceLayout,
} from "../lib/appearance";
import { CommandPalette } from "./CommandPalette";
import { ImportModal } from "./ImportModal";
import { GraphView } from "./GraphView";
import {
  exportNotebookUrl,
  exportNoteUrl,
  triggerExportDownload,
} from "../lib/portability";
import { VersionHistoryDrawer } from "./VersionHistoryDrawer";
import { TemplateGalleryModal } from "./TemplateGalleryModal";
import { TrashModal } from "./TrashModal";
import { NoteEditor } from "./NoteEditor";
import { CanvasEditor } from "./CanvasEditor";
import { DatabaseView } from "./DatabaseView";
import { NoteGalleryView } from "./NoteGalleryView";
import { NoteInspectorPane } from "./NoteInspectorPane";
import { NotesSidebar } from "./NotesSidebar";
import { SplitNotePane } from "./SplitNotePane";
import { SplitTabsBar } from "./SplitTabsBar";
import { WorkspaceLayoutBar } from "./WorkspaceLayoutBar";

export type NoteVisibility = "private" | "household_view" | "household_edit";
export type NoteKind = "document" | "database" | "canvas";
export type NoteSpace = "private" | "household";

export interface Notebook {
  id: string;
  owner_id: string;
  owner_username?: string;
  space: NoteSpace;
  parent_id?: string;
  name: string;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface Note {
  id: string;
  owner_id: string;
  owner_username?: string;
  last_edited_by?: string;
  last_edited_by_username?: string;
  title: string;
  body: string;
  kind?: NoteKind;
  space?: NoteSpace;
  parent_notebook_id?: string;
  parent_database_id?: string;
  is_pinned?: boolean;
  is_template?: boolean;
  visibility: NoteVisibility;
  tags?: string[];
  created_at: string;
  updated_at: string;
}

export interface BacklinkItem {
  id: string;
  title: string;
  kind?: NoteKind;
  space?: NoteSpace;
  visibility: NoteVisibility;
  owner_username?: string;
  snippet?: string;
  updated_at: string;
}

interface NotesViewProps {
  currentMemberId?: string;
  currentMemberRole?: "admin" | "member";
  appearance?: AppearanceProfile;
  onAppearanceChange?: (next: AppearanceProfile) => void;
  onBack?: () => void;
}

const VISIBILITY_LABELS: Record<NoteVisibility, string> = {
  private: "Private",
  household_view: "Household View",
  household_edit: "Household Edit",
};

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const payload = (await res.json().catch(() => ({}))) as { error?: string };
  return payload.error ?? fallback;
}

function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase();
}

export function NotesView({
  currentMemberId,
  currentMemberRole,
  appearance,
  onAppearanceChange,
  onBack,
}: NotesViewProps) {
  const [internalAppearance, setInternalAppearance] = useState<AppearanceProfile>(
    () => loadAppearanceFromStorage() ?? DEFAULT_APPEARANCE,
  );
  const activeAppearance = appearance ?? internalAppearance;
  const activeAppearanceRef = useRef(activeAppearance);
  activeAppearanceRef.current = activeAppearance;

  const commitAppearance = useCallback(
    (next: AppearanceProfile) => {
      if (onAppearanceChange) {
        onAppearanceChange(next);
        return;
      }
      setInternalAppearance(next);
      applyAppearanceToDocument(next);
      saveAppearanceToStorage(next);
      void saveAppearanceToServer(next).catch(() => {});
    },
    [onAppearanceChange],
  );

  const workspaceLayout = activeAppearance.workspace_layout;
  const layoutState = activeAppearance.layout_state ?? {};
  const sidebarCollapsed = Boolean(layoutState.sidebar_collapsed);
  const inspectorOpen = layoutState.inspector_open ?? true;

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [galleryEditing, setGalleryEditing] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [notes, setNotes] = useState<Note[]>([]);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<NoteKind>("document");
  const [space, setSpace] = useState<NoteSpace>("private");
  const [parentNotebookId, setParentNotebookId] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [visibility, setVisibility] = useState<NoteVisibility>("private");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [rawMode, setRawMode] = useState(false);

  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);

  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "unsaved" | "saving" | "saved" | "error">("idle");
  const savedSnapshotRef = useRef<string>("");
  const latestDraftSnapshotRef = useRef<string>("");
  const autoSaveTimerRef = useRef<number | null>(null);
  const [updatingVisibility, setUpdatingVisibility] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [openingDaily, setOpeningDaily] = useState(false);

  const clearAutoSaveTimer = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  const buildSnapshot = useCallback(
    (snapshot: {
      id: string;
      title: string;
      body: string;
      kind: NoteKind;
      space: NoteSpace;
      parentNotebookId: string;
      tags: string[];
    }) =>
      JSON.stringify({
        id: snapshot.id,
        title: snapshot.title.trim(),
        body: snapshot.body,
        kind: snapshot.kind,
        space: snapshot.space,
        parentNotebookId: snapshot.parentNotebookId,
        tags: snapshot.tags,
      }),
    [],
  );

  const applySelectedNote = useCallback(
    (note: Note) => {
      clearAutoSaveTimer();
      const nextKind = note.kind ?? "document";
      const nextSpace = note.space ?? "private";
      const nextNb = note.parent_notebook_id ?? "";
      const nextTags = note.tags ?? [];
      savedSnapshotRef.current = buildSnapshot({
        id: note.id,
        title: note.title,
        body: note.body,
        kind: nextKind,
        space: nextSpace,
        parentNotebookId: nextNb,
        tags: nextTags,
      });
      setSaveState("idle");
      setSelectedId(note.id);
      setIsCreating(false);
      setTitle(note.title);
      setBody(note.body);
      setKind(nextKind);
      setSpace(nextSpace);
      setParentNotebookId(nextNb);
      setIsPinned(Boolean(note.is_pinned));
      setVisibility(note.visibility);
      setTags(nextTags);
      setTagInput("");
      setConfirmDelete(false);
    },
    [buildSnapshot, clearAutoSaveTimer],
  );

  const fetchNotebooks = useCallback(async () => {
    const res = await fetch("/api/notebooks", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = (await res.json()) as { notebooks?: Notebook[] };
    setNotebooks(data.notebooks ?? []);
  }, []);

  const fetchNotes = useCallback(
    async (q: string, tag: string) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (tag.trim()) params.set("tag", tag.trim());
      const queryStr = params.toString();
      const url = queryStr ? `/api/notes?${queryStr}` : "/api/notes";

      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to load notes"));
        return;
      }
      const data = (await res.json()) as { notes: Note[] };
      setNotes(data.notes);
      setKnownTags((prev) => {
        const next = new Set(q.trim() || tag.trim() ? prev : []);
        for (const n of data.notes) {
          for (const t of n.tags ?? []) {
            next.add(t);
          }
        }
        return Array.from(next).sort();
      });
      if (data.notes.length > 0) {
        const preferredId = activeAppearanceRef.current.layout_state?.active_tab;
        const preferred = preferredId ? data.notes.find((n) => n.id === preferredId) : undefined;
        applySelectedNote(preferred ?? data.notes[0]);
      } else {
        setSelectedId(null);
        if (!q.trim() && !tag.trim()) {
          setIsCreating(true);
        } else {
          setIsCreating(false);
        }
      }
    },
    [applySelectedNote],
  );

  useEffect(() => {
    let active = true;
    fetchNotes("", "")
      .then(() => fetchNotebooks())
      .catch(() => {
        if (active) setError("Unable to reach server");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [fetchNotes, fetchNotebooks]);

  useEffect(() => {
    if (!selectedId || isCreating) {
      setBacklinks([]);
      return;
    }
    let active = true;
    Promise.resolve(fetch(`/api/notes/${selectedId}/backlinks`, { credentials: "same-origin" }))
      .then((res) => {
        if (!res || !res.ok) return null;
        return res.json() as Promise<{ backlinks?: BacklinkItem[] }>;
      })
      .then((data) => {
        if (active && data) {
          setBacklinks(data.backlinks ?? []);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedId, isCreating]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedId) ?? null,
    [notes, selectedId],
  );

  const isOwner =
    !currentMemberId || isCreating || !selectedNote || selectedNote.owner_id === currentMemberId;
  const isAdmin = currentMemberRole === "admin";
  const canEdit = isCreating || isOwner || selectedNote?.visibility === "household_edit";
  const canAdminManage = isAdmin && selectedNote?.visibility === "household_edit";
  const canChangeVisibility = isCreating || isOwner || canAdminManage;
  const canDelete = !isCreating && !!selectedNote && (isOwner || canAdminManage);

  const availableTags = useMemo(() => {
    const set = new Set<string>(knownTags);
    for (const n of notes) {
      for (const t of n.tags ?? []) {
        set.add(t);
      }
    }
    if (activeTag) set.add(activeTag);
    return Array.from(set).sort();
  }, [knownTags, notes, activeTag]);

  const updateLayoutState = useCallback(
    (patch: Partial<LayoutState>) => {
      const curr = activeAppearanceRef.current;
      commitAppearance({
        ...curr,
        layout_state: {
          ...(curr.layout_state ?? {}),
          ...patch,
        },
      });
    },
    [commitAppearance],
  );

  const handleSelectLayout = useCallback(
    (nextLayout: WorkspaceLayout) => {
      const curr = activeAppearanceRef.current;
      const prevState = curr.layout_state ?? {};
      let nextTabs = prevState.open_tabs ?? [];
      let nextActive = prevState.active_tab ?? "";
      if (nextLayout === "split-tabs" && selectedId) {
        if (!nextTabs.includes(selectedId)) {
          nextTabs = [...nextTabs, selectedId];
        }
        nextActive = selectedId;
      }
      if (nextLayout === "card-gallery") {
        setGalleryEditing(false);
      }
      commitAppearance({
        ...curr,
        workspace_layout: nextLayout,
        layout_state: {
          ...prevState,
          open_tabs: nextTabs,
          active_tab: nextActive,
        },
      });
    },
    [commitAppearance, selectedId],
  );

  const handleCycleLayout = useCallback(() => {
    const idx = WORKSPACE_LAYOUTS.findIndex((l) => l.id === workspaceLayout);
    const next = WORKSPACE_LAYOUTS[(idx + 1) % WORKSPACE_LAYOUTS.length];
    handleSelectLayout(next.id);
  }, [workspaceLayout, handleSelectLayout]);

  const handleOpenDailyNote = useCallback(async () => {
    if (openingDaily) return;
    setOpeningDaily(true);
    setError(null);
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    try {
      const res = await fetch("/api/notes/daily", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to open daily note"));
        return;
      }
      const data = (await res.json()) as { note: Note; notebook: Notebook; created?: boolean };
      setNotebooks((prev) =>
        prev.some((nb) => nb.id === data.notebook.id) ? prev : [...prev, data.notebook],
      );
      setNotes((prev) =>
        prev.some((n) => n.id === data.note.id)
          ? prev.map((n) => (n.id === data.note.id ? data.note : n))
          : [data.note, ...prev],
      );
      setGraphOpen(false);
      applySelectedNote(data.note);
      setMobileDrawerOpen(false);
      if (workspaceLayout === "card-gallery") {
        setGalleryEditing(true);
      }
      setStatusMessage(data.created ? `Created daily note ${date}.` : `Opened daily note ${date}.`);
    } catch {
      setError("Failed to open daily note");
    } finally {
      setOpeningDaily(false);
    }
  }, [openingDaily, applySelectedNote, workspaceLayout]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === "k") {
          e.preventDefault();
          setPaletteOpen((prev) => !prev);
          return;
        }
        if (lower === "d" && !e.shiftKey) {
          e.preventDefault();
          void handleOpenDailyNote();
          return;
        }
      }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const keyMap: Record<string, WorkspaceLayout> = {
        "1": "atelier-3pane",
        "2": "focus-zen",
        "3": "split-tabs",
        "4": "card-gallery",
      };
      const targetLayout = keyMap[e.key];
      if (targetLayout) {
        e.preventDefault();
        handleSelectLayout(targetLayout);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSelectLayout, handleOpenDailyNote]);

  function selectNote(note: Note) {
    applySelectedNote(note);
    setMobileDrawerOpen(false);
    setError(null);
    setStatusMessage(null);
    if (workspaceLayout === "card-gallery") {
      setGalleryEditing(true);
    }
    if (workspaceLayout === "split-tabs") {
      const existingTabs = layoutState.open_tabs ?? [];
      const nextTabs = existingTabs.includes(note.id) ? existingTabs : [...existingTabs, note.id];
      if (nextTabs.length !== existingTabs.length || layoutState.active_tab !== note.id) {
        updateLayoutState({ open_tabs: nextTabs, active_tab: note.id });
      }
    }
  }

  function handleCloseTab(noteId: string) {
    const existingTabs = layoutState.open_tabs ?? [];
    const nextTabs = existingTabs.filter((id) => id !== noteId);
    const nextSplit = layoutState.split_note_id === noteId ? "" : layoutState.split_note_id ?? "";
    let nextActive = layoutState.active_tab ?? "";
    if (selectedId === noteId) {
      const fallbackId = nextTabs[nextTabs.length - 1] ?? "";
      const fallbackNote = notes.find((n) => n.id === fallbackId);
      if (fallbackNote) {
        applySelectedNote(fallbackNote);
        nextActive = fallbackNote.id;
      } else {
        setSelectedId(null);
        setIsCreating(false);
        nextActive = "";
      }
    }
    updateLayoutState({
      open_tabs: nextTabs,
      active_tab: nextActive,
      split_note_id: nextSplit,
    });
  }

  function handleToggleSplit(noteId: string) {
    const currentSplit = layoutState.split_note_id ?? "";
    updateLayoutState({
      split_note_id: currentSplit === noteId ? "" : noteId,
    });
  }

  async function handleNavigateWikiLink(targetTitle: string) {
    const trimmed = targetTitle.trim();
    if (!trimmed) return;
    const existing = notes.find(
      (n) => n.title.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      selectNote(existing);
      return;
    }

    setError(null);
    try {
      // Check unfiltered accessible notes in case a tag/search filter hid the target.
      const listRes = await fetch("/api/notes", { credentials: "same-origin" });
      if (listRes && listRes.ok) {
        const listData = (await listRes.json()) as { notes?: Note[] };
        const remoteMatch = (listData.notes ?? []).find(
          (n) => n.title.trim().toLowerCase() === trimmed.toLowerCase(),
        );
        if (remoteMatch) {
          setNotes(listData.notes ?? []);
          selectNote(remoteMatch);
          return;
        }
      }

      const res = await fetch("/api/notes", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmed,
          body: "",
          kind: "document",
          space,
          visibility: space === "household" ? "household_edit" : "private",
        }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to create linked note"));
        return;
      }
      const data = (await res.json()) as { note: Note };
      setNotes((prev) => [data.note, ...prev]);
      selectNote(data.note);
    } catch {
      setError("Unable to reach server");
    }
  }

  function startNewNote() {
    clearAutoSaveTimer();
    savedSnapshotRef.current = "";
    setSaveState("idle");
    setSelectedId(null);
    setIsCreating(true);
    setTitle("");
    setBody("");
    setKind("document");
    setSpace("private");
    setParentNotebookId("");
    setIsPinned(false);
    setVisibility("private");
    setTags([]);
    setTagInput("");
    setConfirmDelete(false);
    setError(null);
    setStatusMessage(null);
    setMobileDrawerOpen(false);
    if (workspaceLayout === "card-gallery") {
      setGalleryEditing(true);
    }
  }

  async function handleTogglePin() {
    if (!selectedId || isCreating || !canEdit) return;
    setError(null);
    try {
      const res = await fetch(`/api/notes/${selectedId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_pinned: !isPinned }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to update pin"));
        return;
      }
      const data = (await res.json()) as { note: Note };
      setNotes((prev) => prev.map((n) => (n.id === data.note.id ? data.note : n)));
      setIsPinned(Boolean(data.note.is_pinned));
    } catch {
      setError("Unable to reach server");
    }
  }

  async function handleToggleTemplate() {
    if (!selectedNote) return;
    const next = !selectedNote.is_template;
    const res = await fetch(`/api/notes/${selectedNote.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_template: next }),
    });
    if (!res.ok) {
      setError(await readErrorMessage(res, "Failed to update template status"));
      return;
    }
    const data = (await res.json()) as { note: Note };
    setNotes((prev) => prev.map((n) => (n.id === data.note.id ? data.note : n)));
    setStatusMessage(next ? "Saved as template." : "Removed from templates.");
  }

  async function handleCreateNotebook(name: string, nbSpace: NoteSpace, parentId?: string) {
    setError(null);
    try {
      const res = await fetch("/api/notebooks", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, space: nbSpace, ...(parentId ? { parent_id: parentId } : {}) }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to create notebook"));
        return;
      }
      const data = (await res.json()) as { notebook: Notebook };
      setNotebooks((prev) => [...prev, data.notebook]);
    } catch {
      setError("Unable to reach server");
    }
  }

  async function handleRenameNotebook(id: string, name: string) {
    setError(null);
    try {
      const res = await fetch(`/api/notebooks/${id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to rename notebook"));
        return;
      }
      const data = (await res.json()) as { notebook: Notebook };
      setNotebooks((prev) => prev.map((nb) => (nb.id === data.notebook.id ? data.notebook : nb)));
    } catch {
      setError("Unable to reach server");
    }
  }

  async function handleDeleteNotebook(id: string) {
    setError(null);
    try {
      const res = await fetch(`/api/notebooks/${id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to delete notebook"));
        return;
      }
      setNotebooks((prev) => prev.filter((nb) => nb.id !== id && nb.parent_id !== id));
      setNotes((prev) =>
        prev.map((n) => (n.parent_notebook_id === id ? { ...n, parent_notebook_id: undefined } : n)),
      );
      if (parentNotebookId === id) setParentNotebookId("");
    } catch {
      setError("Unable to reach server");
    }
  }

  function addTagFromInput() {
    const clean = normalizeTag(tagInput);
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    setTagInput("");
  }

  function removeTag(target: string) {
    setTags((prev) => prev.filter((t) => t !== target));
  }

  async function updateNoteVisibility(noteId: string, nextVis: NoteVisibility) {
    setUpdatingVisibility(true);
    try {
      const res = await fetch(`/api/notes/${noteId}/visibility`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: nextVis }),
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to update visibility"));
        return;
      }
      const data = (await res.json()) as { note: Note };
      setNotes((prev) => prev.map((n) => (n.id === data.note.id ? data.note : n)));
      if (selectedId === data.note.id) {
        setVisibility(data.note.visibility);
      }
      setStatusMessage("Visibility updated");
    } catch {
      setError("Unable to reach server");
    } finally {
      setUpdatingVisibility(false);
    }
  }

  async function handleVisibilityChange(nextVis: NoteVisibility) {
    setError(null);
    setStatusMessage(null);
    if (isCreating || !selectedId) {
      setVisibility(nextVis);
      return;
    }
    await updateNoteVisibility(selectedId, nextVis);
  }

  const persistCurrentNote = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (!canEdit) return;
      if (!silent) {
        setError(null);
        setStatusMessage(null);
      }
      const trimmedTitle = title.trim();
      if (!trimmedTitle) {
        if (!silent) setError("Title is required");
        return;
      }

      clearAutoSaveTimer();

      const requestSnapshot = isCreating || !selectedId
        ? ""
        : buildSnapshot({
            id: selectedId,
            title: trimmedTitle,
            body,
            kind,
            space,
            parentNotebookId,
            tags,
          });

      setSaving(true);
      setSaveState("saving");
      try {
        const isNew = isCreating || !selectedId;
        const url = isNew ? "/api/notes" : `/api/notes/${selectedId}`;
        const method = isNew ? "POST" : "PUT";

        const res = await fetch(url, {
          method,
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: trimmedTitle,
            body,
            kind,
            space,
            parent_notebook_id: parentNotebookId,
            tags,
            ...(isNew ? { visibility, is_pinned: isPinned } : {}),
          }),
        });
        if (!res.ok) {
          setSaveState("error");
          setError(await readErrorMessage(res, "Failed to save note"));
          return;
        }

        const data = (await res.json()) as { note: Note };
        const nextKind = data.note.kind ?? "document";
        const nextSpace = data.note.space ?? "private";
        const nextNb = data.note.parent_notebook_id ?? "";
        const nextTags = data.note.tags ?? [];
        const responseSnapshot = buildSnapshot({
          id: data.note.id,
          title: data.note.title,
          body: data.note.body,
          kind: nextKind,
          space: nextSpace,
          parentNotebookId: nextNb,
          tags: nextTags,
        });
        savedSnapshotRef.current = responseSnapshot;
        if (isNew) {
          setNotes((prev) => [data.note, ...prev]);
          setSelectedId(data.note.id);
          setIsCreating(false);
        } else {
          setNotes((prev) => prev.map((n) => (n.id === data.note.id ? data.note : n)));
        }

        // Only update form fields if the user hasn't typed newer edits while the request was in flight.
        const hasNewerEdits =
          !isNew && latestDraftSnapshotRef.current !== "" && latestDraftSnapshotRef.current !== requestSnapshot;
        if (!hasNewerEdits) {
          setTitle(data.note.title);
          setBody(data.note.body);
          setKind(nextKind);
          setSpace(nextSpace);
          setParentNotebookId(nextNb);
          setIsPinned(Boolean(data.note.is_pinned));
          setVisibility(data.note.visibility);
          setTags(nextTags);
          setSaveState("saved");
        } else {
          setSaveState("unsaved");
        }
        if (!silent) {
          setStatusMessage("Saved");
        }
      } catch {
        setSaveState("error");
        setError("Unable to reach server");
      } finally {
        setSaving(false);
      }
    },
    [
      body,
      buildSnapshot,
      canEdit,
      clearAutoSaveTimer,
      isCreating,
      isPinned,
      kind,
      parentNotebookId,
      selectedId,
      space,
      tags,
      title,
      visibility,
    ],
  );

  async function handleSave() {
    await persistCurrentNote({ silent: false });
  }

  useEffect(() => {
    if (isCreating || !selectedId || !canEdit) return;
    if (!title.trim()) return;
    const currentSnapshot = buildSnapshot({
      id: selectedId,
      title,
      body,
      kind,
      space,
      parentNotebookId,
      tags,
    });
    latestDraftSnapshotRef.current = currentSnapshot;
    if (currentSnapshot === savedSnapshotRef.current) return;

    setSaveState("unsaved");
    const timer = window.setTimeout(() => {
      void persistCurrentNote({ silent: true });
    }, 800);
    autoSaveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    body,
    buildSnapshot,
    canEdit,
    isCreating,
    kind,
    parentNotebookId,
    persistCurrentNote,
    selectedId,
    space,
    tags,
    title,
  ]);

  async function handleDelete() {
    if (!selectedId || !canDelete) return;
    setError(null);
    setStatusMessage(null);
    setDeleting(true);
    try {
      const res = await fetch(`/api/notes/${selectedId}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        setError(await readErrorMessage(res, "Failed to delete note"));
        return;
      }

      const deletedId = selectedId;
      const remaining = notes.filter((n) => n.id !== deletedId);
      setNotes(remaining);
      setConfirmDelete(false);
      const prevTabs = layoutState.open_tabs ?? [];
      const nextTabs = prevTabs.filter((id) => id !== deletedId);
      const nextSplit = layoutState.split_note_id === deletedId ? "" : layoutState.split_note_id ?? "";
      const nextActive =
        layoutState.active_tab === deletedId ? (remaining[0]?.id ?? "") : layoutState.active_tab ?? "";
      if (
        nextTabs.length !== prevTabs.length ||
        nextSplit !== (layoutState.split_note_id ?? "") ||
        nextActive !== (layoutState.active_tab ?? "")
      ) {
        updateLayoutState({ open_tabs: nextTabs, split_note_id: nextSplit, active_tab: nextActive });
      }
      if (remaining.length > 0) {
        selectNote(remaining[0]);
      } else {
        startNewNote();
      }
    } catch {
      setError("Unable to reach server");
    } finally {
      setDeleting(false);
    }
  }

  async function runFilterFetch(q: string, tag: string) {
    setError(null);
    try {
      await fetchNotes(q, tag);
    } catch {
      setError("Unable to reach server");
    }
  }

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    setActiveQuery(searchInput);
    await runFilterFetch(searchInput, activeTag);
  }

  async function handleTagFilter(tag: string) {
    const nextTag = activeTag === tag ? "" : tag;
    setActiveTag(nextTag);
    await runFilterFetch(activeQuery, nextTag);
  }

  async function handleClearFilters() {
    setSearchInput("");
    setActiveQuery("");
    setActiveTag("");
    await runFilterFetch("", "");
  }

  const openTabNotes = useMemo(() => {
    const ids = layoutState.open_tabs ?? [];
    const byId = new Map(notes.map((n) => [n.id, n]));
    return ids.map((id) => byId.get(id)).filter((n): n is Note => Boolean(n));
  }, [layoutState.open_tabs, notes]);

  const splitNote = useMemo(() => {
    if (!layoutState.split_note_id) return null;
    return notes.find((n) => n.id === layoutState.split_note_id) ?? null;
  }, [layoutState.split_note_id, notes]);

  function renderSidebar() {
    return (
      <NotesSidebar
        notes={notes}
        notebooks={notebooks}
        selectedId={selectedId}
        isCreating={isCreating}
        currentMemberId={currentMemberId}
        currentMemberRole={currentMemberRole}
        searchInput={searchInput}
        activeQuery={activeQuery}
        activeTag={activeTag}
        availableTags={availableTags}
        onSearchInputChange={setSearchInput}
        onSearchSubmit={handleSearchSubmit}
        onTagFilter={handleTagFilter}
        onClearFilters={handleClearFilters}
        onSelectNote={selectNote}
        onChangeNoteVisibility={updateNoteVisibility}
        onCreateNotebook={handleCreateNotebook}
        onRenameNotebook={handleRenameNotebook}
        onDeleteNotebook={handleDeleteNotebook}
        onExportNotebook={(nb, format) => {
          const ext = format === "html" ? "html" : "zip";
          void triggerExportDownload(exportNotebookUrl(nb.id, format), `${nb.name}.${ext}`).catch(
            (err) => setError(err instanceof Error ? err.message : "Export failed"),
          );
        }}
      />
    );
  }

  if (loading) {
    return (
      <section className="rounded-2xl border border-stone-200 bg-white p-6">
        <p className="text-sm text-stone-600">Loading Notes…</p>
      </section>
    );
  }

  const layoutMeta = getWorkspaceLayoutMeta(workspaceLayout);
  const showDesktopSidebar = layoutMeta.supportsSidebar && !sidebarCollapsed;
  const showDesktopInspector = layoutMeta.supportsInspector && inspectorOpen;

  let desktopGridClass = "grid gap-6 items-start";
  if (workspaceLayout === "atelier-3pane") {
    if (showDesktopSidebar && showDesktopInspector) {
      desktopGridClass = "grid gap-6 items-start md:grid-cols-[260px_1fr] lg:grid-cols-[260px_1fr_240px]";
    } else if (showDesktopSidebar) {
      desktopGridClass = "grid gap-6 items-start md:grid-cols-[260px_1fr]";
    } else if (showDesktopInspector) {
      desktopGridClass = "grid gap-6 items-start lg:grid-cols-[1fr_240px]";
    }
  } else if (workspaceLayout === "split-tabs") {
    desktopGridClass = showDesktopSidebar
      ? "grid gap-6 items-start md:grid-cols-[260px_1fr]"
      : "grid gap-6 items-start";
  }

  return (
    <section className="space-y-4" data-active-layout={workspaceLayout}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Open spaces drawer"
            onClick={() => setMobileDrawerOpen(true)}
            className={`${workspaceLayout === "focus-zen" ? "" : "md:hidden "}rounded-lg border px-2.5 py-1.5 text-xs font-medium`}
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            ☰ Spaces
          </button>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100"
            >
              Back
            </button>
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-stone-900">Notes</h1>
            <p className="hidden sm:block text-xs text-stone-500">
              Private and Household Markdown notes with tags and full-text search
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <WorkspaceLayoutBar
            layout={workspaceLayout}
            sidebarCollapsed={sidebarCollapsed}
            inspectorOpen={inspectorOpen}
            onSelectLayout={handleSelectLayout}
            onToggleSidebar={() => updateLayoutState({ sidebar_collapsed: !sidebarCollapsed })}
            onToggleInspector={() => updateLayoutState({ inspector_open: !inspectorOpen })}
          />
          <button
            type="button"
            aria-pressed={graphOpen}
            onClick={() => setGraphOpen((prev) => !prev)}
            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: graphOpen ? "var(--ollin-accent)" : "var(--ollin-surface)",
              color: graphOpen ? "var(--ollin-accent-ink)" : "var(--ollin-ink)",
            }}
          >
            Graph
          </button>
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            Templates
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="ollin-no-print rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            Import
          </button>
          <button
            type="button"
            onClick={() => setTrashOpen(true)}
            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            Trash
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title="Command Palette (Cmd+K)"
            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            Search ⌘K
          </button>
          <button
            type="button"
            onClick={() => {
              void handleOpenDailyNote();
            }}
            disabled={openingDaily}
            title="Open Daily Note (Cmd+D)"
            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors hover:opacity-80 disabled:opacity-50"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            Daily Note
          </button>
          <button
            type="button"
            onClick={() => {
              setGraphOpen(false);
              startNewNote();
            }}
            className="rounded-lg bg-stone-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-stone-800"
          >
            New Note
          </button>
        </div>
      </div>

      {workspaceLayout === "split-tabs" && (
        <SplitTabsBar
          openNotes={openTabNotes}
          activeNoteId={selectedId}
          splitNoteId={layoutState.split_note_id ?? ""}
          allNotes={notes}
          onSelectTab={selectNote}
          onCloseTab={handleCloseTab}
          onToggleSplit={handleToggleSplit}
        />
      )}

      {graphOpen ? (
        <GraphView
          activeNoteId={selectedId}
          availableTags={availableTags}
          onSelectNote={(noteId) => {
            const target = notes.find((n) => n.id === noteId);
            if (target) {
              selectNote(target);
              setGraphOpen(false);
            }
          }}
          onClose={() => setGraphOpen(false)}
        />
      ) : workspaceLayout === "card-gallery" && !galleryEditing ? (
        <NoteGalleryView
          notes={notes}
          notebooks={notebooks}
          selectedId={selectedId}
          onOpenNote={selectNote}
          onNewNote={startNewNote}
        />
      ) : (
      <div className={desktopGridClass}>
        {showDesktopSidebar && <div className="hidden md:block">{renderSidebar()}</div>}

        <div
          className={
            workspaceLayout === "split-tabs" && splitNote
              ? "grid grid-cols-1 gap-4 lg:grid-cols-2"
              : "min-w-0"
          }
        >
        <div className="ollin-paper-surface ollin-note-page space-y-4 border p-5">
          {workspaceLayout === "card-gallery" && galleryEditing && (
            <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--ollin-border)" }}>
              <button
                type="button"
                onClick={() => setGalleryEditing(false)}
                className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
                style={{
                  borderColor: "var(--ollin-border)",
                  color: "var(--ollin-ink)",
                }}
              >
                ← Back to Gallery
              </button>
            </div>
          )}
          {!isCreating && !selectedId ? (
            <div className="py-12 text-center">
              <p className="text-sm text-stone-600">
                No notes match your current search or tag filter.
              </p>
              <div className="mt-4 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100"
                >
                  Clear filters
                </button>
                <button
                  type="button"
                  onClick={startNewNote}
                  className="rounded-lg bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800"
                >
                  New Note
                </button>
              </div>
            </div>
          ) : (
            <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-2">
              <input
                type="text"
                aria-label="Note title"
                placeholder="Note title"
                value={title}
                readOnly={!canEdit}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-base font-medium text-stone-900 focus:border-stone-900 focus:outline-none read-only:bg-stone-50"
              />

              {canChangeVisibility ? (
                <select
                  aria-label="Visibility"
                  value={visibility}
                  disabled={updatingVisibility}
                  onChange={(e) => handleVisibilityChange(e.target.value as NoteVisibility)}
                  className="shrink-0 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 focus:border-stone-900 focus:outline-none"
                >
                  <option value="private">Private</option>
                  <option value="household_view">Household View</option>
                  <option value="household_edit">Household Edit</option>
                </select>
              ) : (
                <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
                  {VISIBILITY_LABELS[visibility]}
                </span>
              )}

              {selectedNote &&
                selectedNote.visibility !== "private" &&
                selectedNote.last_edited_by_username && (
                  <span className="shrink-0 text-xs text-stone-500">
                    Last edited by {selectedNote.last_edited_by_username}
                  </span>
                )}

              {!canEdit && (
                <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800">
                  Read-only
                </span>
              )}
            </div>

            {kind === "document" && (
              <button
                type="button"
                onClick={() => setRawMode((prev) => !prev)}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                {rawMode ? "Rich Text" : "Raw Markdown"}
              </button>
            )}
          </div>

          {selectedNote?.parent_database_id && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  const parentDb = notes.find((n) => n.id === selectedNote.parent_database_id);
                  if (parentDb) {
                    selectNote(parentDb);
                  }
                }}
                className="rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-medium hover:opacity-80"
              >
                ← Back to{" "}
                {notes.find((n) => n.id === selectedNote.parent_database_id)?.title ?? "Database"}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Note kind"
              value={kind}
              disabled={!canEdit}
              onChange={(e) => setKind(e.target.value as NoteKind)}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-700 focus:border-stone-900 focus:outline-none"
            >
              <option value="document">Document</option>
              <option value="database">Database</option>
              <option value="canvas">Canvas</option>
            </select>

            <select
              aria-label="Note space"
              value={space}
              disabled={!canChangeVisibility}
              onChange={(e) => {
                const nextSpace = e.target.value as NoteSpace;
                setSpace(nextSpace);
                setParentNotebookId("");
                if (isCreating) {
                  setVisibility(nextSpace === "household" ? "household_edit" : "private");
                }
              }}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-700 focus:border-stone-900 focus:outline-none"
            >
              <option value="private">Private Space</option>
              <option value="household">Household Space</option>
            </select>

            <select
              aria-label="Note notebook"
              value={parentNotebookId}
              disabled={!canEdit}
              onChange={(e) => setParentNotebookId(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs text-stone-700 focus:border-stone-900 focus:outline-none"
            >
              <option value="">No Notebook</option>
              {notebooks
                .filter((nb) => nb.space === space)
                .map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
            </select>

            {!isCreating && selectedId && (
              <>
                <button
                  type="button"
                  aria-label="Version history"
                  onClick={() => setHistoryOpen(true)}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                >
                  History
                </button>
                <div className="ollin-no-print relative">
                  <button
                    type="button"
                    aria-label="Export note"
                    onClick={() => setExportMenuOpen((prev) => !prev)}
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Export
                  </button>
                  {exportMenuOpen && (
                    <div className="absolute right-0 z-20 mt-1 w-36 rounded-lg border border-stone-200 bg-white py-1 shadow-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          void triggerExportDownload(
                            exportNoteUrl(selectedId, "md"),
                            `${title || "note"}.md`,
                          ).catch((err) =>
                            setError(err instanceof Error ? err.message : "Export failed"),
                          );
                        }}
                        className="block w-full px-3 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100"
                      >
                        Export .md
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          void triggerExportDownload(
                            exportNoteUrl(selectedId, "zip"),
                            `${title || "note"}.zip`,
                          ).catch((err) =>
                            setError(err instanceof Error ? err.message : "Export failed"),
                          );
                        }}
                        className="block w-full px-3 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100"
                      >
                        Export .zip
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          void triggerExportDownload(
                            exportNoteUrl(selectedId, "html"),
                            `${title || "note"}.html`,
                          ).catch((err) =>
                            setError(err instanceof Error ? err.message : "Export failed"),
                          );
                        }}
                        className="block w-full px-3 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100"
                      >
                        Export .html
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          window.print();
                        }}
                        className="block w-full px-3 py-1.5 text-left text-xs text-stone-700 hover:bg-stone-100"
                      >
                        Print / PDF
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {!isCreating && selectedId && canEdit && (
              <>
                <button
                  type="button"
                  aria-label={isPinned ? "Unpin note" : "Pin note"}
                  onClick={handleTogglePin}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    isPinned
                      ? "border-amber-300 bg-amber-50 text-amber-800"
                      : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                  }`}
                >
                  {isPinned ? "Pinned" : "Pin"}
                </button>
                <button
                  type="button"
                  aria-label={selectedNote?.is_template ? "Unmark template" : "Mark as template"}
                  onClick={() => void handleToggleTemplate()}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    selectedNote?.is_template
                      ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                      : "border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                  }`}
                >
                  {selectedNote?.is_template ? "Template" : "Save as Template"}
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700"
              >
                <span>#{tag}</span>
                {canEdit && (
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => removeTag(tag)}
                    className="ml-0.5 text-stone-500 hover:text-stone-900"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}

            {canEdit && (
              <input
                type="text"
                aria-label="Add tag"
                placeholder="Add tag…"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTagFromInput();
                  }
                }}
                className="rounded-full border border-stone-300 px-2.5 py-0.5 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
              />
            )}
          </div>

          {kind === "canvas" ? (
            <CanvasEditor
              value={body}
              onChange={setBody}
              readOnly={!canEdit}
              noteId={selectedNote?.id}
              appearance={activeAppearance}
              availableNotes={notes}
              onOpenNote={(targetId) => {
                const target = notes.find((n) => n.id === targetId);
                if (target) {
                  selectNote(target);
                }
              }}
            />
          ) : kind === "database" && selectedNote ? (
            <DatabaseView
              databaseNote={selectedNote}
              allNotes={notes}
              readOnly={!canEdit}
              onOpenNote={(rowNote) => {
                setNotes((prev) =>
                  prev.some((n) => n.id === rowNote.id) ? prev : [rowNote, ...prev],
                );
                selectNote(rowNote);
              }}
              onRowNoteCreated={(rowNote) => {
                setNotes((prev) =>
                  prev.some((n) => n.id === rowNote.id) ? prev : [rowNote, ...prev],
                );
              }}
            />
          ) : rawMode ? (
            <textarea
              aria-label="Raw Markdown"
              value={body}
              readOnly={!canEdit}
              onChange={(e) => setBody(e.target.value)}
              rows={12}
              placeholder="Write Markdown…"
              className="w-full rounded-xl border border-stone-300 bg-stone-50 p-4 font-mono text-sm text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none"
            />
          ) : (
            <NoteEditor
              value={body}
              onChange={setBody}
              readOnly={!canEdit}
              noteId={selectedNote?.id}
              availableNotes={notes}
              onNavigateWikiLink={(targetTitle) => void handleNavigateWikiLink(targetTitle)}
            />
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {statusMessage && (
            <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
              {statusMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-3">
              {canEdit && (
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              )}
              {canEdit && saveState !== "idle" && (
                <span
                  aria-live="polite"
                  className="text-xs font-medium"
                  style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
                >
                  {saveState === "unsaved" && "Unsaved changes"}
                  {saveState === "saving" && "Saving changes…"}
                  {saveState === "saved" && "All changes saved"}
                  {saveState === "error" && "Auto-save failed"}
                </span>
              )}
            </div>

            {canDelete && (
              <div>
                {confirmDelete ? (
                  <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5">
                    <span className="text-xs font-medium text-red-800">Delete this note?</span>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded bg-red-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {deleting ? "Deleting…" : "Confirm delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    Delete
                  </button>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </div>
        {workspaceLayout === "split-tabs" && splitNote && (
          <SplitNotePane
            note={splitNote}
            allNotes={notes}
            currentMemberId={currentMemberId}
            appearance={activeAppearance}
            onChangeSplitNote={(id) => updateLayoutState({ split_note_id: id })}
            onCloseSplit={() => updateLayoutState({ split_note_id: "" })}
            onNoteUpdated={(updated) =>
              setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)))
            }
          />
        )}
        </div>

        {showDesktopInspector && (
          <NoteInspectorPane
            note={selectedNote}
            draft={{ body, kind, space, parentNotebookId, visibility, tags }}
            notebooks={notebooks}
            backlinks={backlinks}
            onSelectBacklink={(targetId) => {
              const found = notes.find((n) => n.id === targetId);
              if (found) selectNote(found);
            }}
          />
        )}
      </div>
      )}

      {mobileDrawerOpen && (
        <div className={`fixed inset-0 z-40 flex ${workspaceLayout === "focus-zen" ? "" : "md:hidden"}`}>
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Spaces and Notebooks"
            className="relative z-50 h-full w-80 max-w-[85vw] overflow-y-auto border-r p-4 shadow-2xl"
            style={{
              backgroundColor: "var(--ollin-surface)",
              borderColor: "var(--ollin-border)",
            }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold" style={{ color: "var(--ollin-ink)" }}>
                Spaces &amp; Notebooks
              </span>
              <button
                type="button"
                aria-label="Close spaces drawer"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                style={{
                  borderColor: "var(--ollin-border)",
                  color: "var(--ollin-ink)",
                }}
              >
                Close
              </button>
            </div>
            {renderSidebar()}
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile quick actions"
        className="fixed bottom-0 inset-x-0 z-30 flex items-center justify-around border-t px-2 py-2 md:hidden"
        style={{
          backgroundColor: "var(--ollin-surface)",
          borderColor: "var(--ollin-border)",
        }}
      >
        <button
          type="button"
          aria-label="Mobile spaces"
          onClick={() => setMobileDrawerOpen(true)}
          className="min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{ color: "var(--ollin-ink)" }}
        >
          Spaces
        </button>
        <button
          type="button"
          aria-label="Quick capture"
          onClick={startNewNote}
          className="min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{
            backgroundColor: "var(--ollin-accent)",
            color: "var(--ollin-accent-ink)",
          }}
        >
          + Capture
        </button>
        <button
          type="button"
          aria-label="Toggle focus layout"
          onClick={() =>
            handleSelectLayout(workspaceLayout === "focus-zen" ? "atelier-3pane" : "focus-zen")
          }
          className="min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{ color: "var(--ollin-ink)" }}
        >
          {workspaceLayout === "focus-zen" ? "Exit Focus" : "Focus"}
        </button>
        <button
          type="button"
          aria-label="Cycle layout"
          onClick={handleCycleLayout}
          className="min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{ color: "var(--ollin-ink)" }}
        >
          Layout
        </button>
      </nav>
      {historyOpen && selectedNote && (
        <VersionHistoryDrawer
          noteId={selectedNote.id}
          canEdit={canEdit}
          onClose={() => setHistoryOpen(false)}
          onRestored={(raw) => {
            const restored = raw as Note;
            setNotes((prev) => prev.map((n) => (n.id === restored.id ? restored : n)));
            selectNote(restored);
            setStatusMessage("Version restored.");
          }}
        />
      )}
      {templatesOpen && (
        <TemplateGalleryModal
          notebooks={notebooks}
          onClose={() => setTemplatesOpen(false)}
          onInstantiated={(raw) => {
            const created = raw as Note;
            setNotes((prev) => [created, ...prev]);
            selectNote(created);
            setStatusMessage("Note created from template.");
          }}
        />
      )}
      {trashOpen && (
        <TrashModal
          onClose={() => setTrashOpen(false)}
          onRestoredNote={(raw) => {
            const restored = raw as Note;
            setNotes((prev) => [restored, ...prev.filter((n) => n.id !== restored.id)]);
            setStatusMessage("Note restored from trash.");
          }}
          onRestoredNotebook={(raw) => {
            const restored = raw as Notebook;
            setNotebooks((prev) => [...prev.filter((nb) => nb.id !== restored.id), restored]);
            setStatusMessage("Notebook restored from trash.");
          }}
        />
      )}
      <ImportModal
        open={importOpen}
        notebooks={notebooks}
        onClose={() => setImportOpen(false)}
        onImported={(result) => {
          if (result.notebooks.length > 0) {
            setNotebooks((prev) => [...prev, ...result.notebooks]);
          }
          if (result.notes.length > 0) {
            setNotes((prev) => [...result.notes, ...prev]);
            selectNote(result.notes[0]);
          }
          setStatusMessage(
            `Imported ${result.notes.length} note${result.notes.length === 1 ? "" : "s"}${
              result.attachments_count > 0 ? ` and ${result.attachments_count} attachment(s)` : ""
            }.`,
          );
        }}
      />
      <CommandPalette
        open={paletteOpen}
        notes={notes}
        notebooks={notebooks}
        availableTags={availableTags}
        activeLayout={workspaceLayout}
        activeTheme={activeAppearance.theme_id}
        graphOpen={graphOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectNote={(note) => {
          setGraphOpen(false);
          selectNote(note);
        }}
        onSelectNotebook={(nb) => {
          setGraphOpen(false);
          const firstNote = notes.find((n) => n.parent_notebook_id === nb.id);
          if (firstNote) {
            selectNote(firstNote);
            return;
          }
          startNewNote();
          setSpace(nb.space);
          setParentNotebookId(nb.id);
          setVisibility(nb.space === "household" ? "household_view" : "private");
        }}
        onSelectTag={(tag) => {
          setGraphOpen(false);
          void handleTagFilter(tag);
        }}
        onNewNote={() => {
          setGraphOpen(false);
          startNewNote();
        }}
        onOpenDailyNote={() => {
          void handleOpenDailyNote();
        }}
        onToggleGraph={() => setGraphOpen((prev) => !prev)}
        onSelectLayout={handleSelectLayout}
        onSelectTheme={(themeId: Exclude<ThemeId, "custom">) => {
          commitAppearance({
            ...activeAppearanceRef.current,
            theme_id: themeId,
          });
        }}
      />
    </section>
  );
}
