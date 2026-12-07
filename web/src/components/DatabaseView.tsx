import { useCallback, useEffect, useMemo, useState } from "react";
import type { Note } from "./NotesView";

export type PropertyType =
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "date"
  | "checkbox"
  | "url"
  | "person"
  | "relation";

export type ViewType = "table" | "kanban" | "gallery" | "list";

export interface SelectChoice {
  id: string;
  label: string;
  color?: string;
}

export interface PropertyOptions {
  choices?: SelectChoice[];
  target_database_id?: string;
}

export interface DatabaseProperty {
  id: string;
  database_id: string;
  name: string;
  type: PropertyType;
  options: PropertyOptions;
  sort_order: number;
}

export interface DatabaseFilter {
  property_id: string;
  operator: string;
  value?: unknown;
}

export interface DatabaseSort {
  property_id: string;
  direction: "asc" | "desc";
}

export interface DatabaseViewConfig {
  filters?: DatabaseFilter[];
  sorts?: DatabaseSort[];
  group_by?: string;
}

export interface DatabaseViewItem {
  id: string;
  database_id: string;
  name: string;
  type: ViewType;
  config: DatabaseViewConfig;
  sort_order: number;
}

export interface DatabaseRow extends Note {
  properties: Record<string, unknown>;
}

export interface DatabaseGroup {
  key: string;
  label: string;
  rows: DatabaseRow[];
}

interface MemberOption {
  id: string;
  username: string;
}

interface DatabaseViewProps {
  databaseNote: Note;
  allNotes: Note[];
  readOnly?: boolean;
  onOpenNote: (note: Note) => void;
  onRowNoteCreated?: (note: Note) => void;
}

const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  text: "Text",
  number: "Number",
  select: "Select",
  multi_select: "Multi-Select",
  date: "Date",
  checkbox: "Checkbox",
  url: "URL",
  person: "Person",
  relation: "Relation",
};

const VIEW_TYPE_LABELS: Record<ViewType, string> = {
  table: "Table",
  kanban: "Kanban",
  gallery: "Gallery",
  list: "List",
};

export function DatabaseView({
  databaseNote,
  allNotes,
  readOnly = false,
  onOpenNote,
  onRowNoteCreated,
}: DatabaseViewProps) {
  const [properties, setProperties] = useState<DatabaseProperty[]>([]);
  const [views, setViews] = useState<DatabaseViewItem[]>([]);
  const [rows, setRows] = useState<DatabaseRow[]>([]);
  const [groups, setGroups] = useState<DatabaseGroup[] | null>(null);
  const [activeViewId, setActiveViewId] = useState<string>("");
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [relationRowsByDb, setRelationRowsByDb] = useState<Record<string, DatabaseRow[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add property state
  const [showAddProp, setShowAddProp] = useState(false);
  const [newPropName, setNewPropName] = useState("");
  const [newPropType, setNewPropType] = useState<PropertyType>("text");
  const [newPropChoices, setNewPropChoices] = useState("Todo, Doing, Done");
  const [newPropTargetDb, setNewPropTargetDb] = useState("");

  // Add row state
  const [newRowTitle, setNewRowTitle] = useState("");

  // Add view state
  const [showAddView, setShowAddView] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [newViewType, setNewViewType] = useState<ViewType>("kanban");

  // Filter / Sort / Group UI state
  const [filters, setFilters] = useState<DatabaseFilter[]>([]);
  const [sorts, setSorts] = useState<DatabaseSort[]>([]);
  const [groupBy, setGroupBy] = useState<string>("");
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);

  const activeView = useMemo(
    () => views.find((v) => v.id === activeViewId) ?? views[0] ?? null,
    [views, activeViewId],
  );

  const otherDatabases = useMemo(
    () => allNotes.filter((n) => n.kind === "database" && n.id !== databaseNote.id),
    [allNotes, databaseNote.id],
  );

  const fetchDatabase = useCallback(
    async (opts?: {
      viewId?: string;
      filters?: DatabaseFilter[];
      sorts?: DatabaseSort[];
      groupBy?: string;
      useQueryEndpoint?: boolean;
    }) => {
      setError(null);
      try {
        const usePost = opts?.useQueryEndpoint;
        let res: Response;
        if (usePost) {
          res = await fetch(`/api/databases/${databaseNote.id}/query`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              view_id: opts.viewId ?? activeViewId,
              filters: opts.filters ?? filters,
              sorts: opts.sorts ?? sorts,
              group_by: opts.groupBy ?? groupBy,
            }),
          });
        } else {
          const qs = opts?.viewId ? `?view_id=${encodeURIComponent(opts.viewId)}` : "";
          res = await fetch(`/api/databases/${databaseNote.id}${qs}`, {
            credentials: "same-origin",
          });
        }

        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          setError(payload.error ?? "Failed to load database");
          return;
        }

        const data = (await res.json()) as {
          properties?: DatabaseProperty[];
          views?: DatabaseViewItem[];
          rows?: DatabaseRow[];
          groups?: DatabaseGroup[] | null;
        };

        const loadedProps = data.properties ?? [];
        const loadedViews = data.views ?? [];
        setProperties(loadedProps);
        setViews(loadedViews);
        setRows(data.rows ?? []);
        setGroups(data.groups ?? null);

        const targetView =
          loadedViews.find((v) => v.id === (opts?.viewId ?? activeViewId)) ?? loadedViews[0];
        if (targetView && !opts?.useQueryEndpoint) {
          setActiveViewId(targetView.id);
          setFilters(targetView.config?.filters ?? []);
          setSorts(targetView.config?.sorts ?? []);
          setGroupBy(targetView.config?.group_by ?? "");
        }
      } catch {
        setError("Unable to reach server");
      } finally {
        setLoading(false);
      }
    },
    [databaseNote.id, activeViewId, filters, sorts, groupBy],
  );

  useEffect(() => {
    setLoading(true);
    setActiveViewId("");
    void fetchDatabase();
  }, [databaseNote.id]);

  // Fetch household members for Person property
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/members", { credentials: "same-origin" });
        if (!res?.ok) return;
        const data = (await res.json()) as { members?: MemberOption[] } | null;
        if (active && data?.members) {
          setMembers(data.members);
        }
      } catch {
        // Ignore member fetch errors in degraded/test environments
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Fetch target rows for any Relation properties
  useEffect(() => {
    const targetIds = Array.from(
      new Set(
        properties
          .filter((p) => p.type === "relation" && p.options?.target_database_id)
          .map((p) => p.options.target_database_id as string),
      ),
    );
    for (const targetId of targetIds) {
      if (relationRowsByDb[targetId]) continue;
      (async () => {
        try {
          const res = await fetch(`/api/databases/${targetId}`, { credentials: "same-origin" });
          if (!res?.ok) return;
          const data = (await res.json()) as { rows?: DatabaseRow[] } | null;
          if (data?.rows) {
            setRelationRowsByDb((prev) => ({ ...prev, [targetId]: data.rows ?? [] }));
          }
        } catch {
          // Ignore relation fetch errors
        }
      })();
    }
  }, [properties, relationRowsByDb]);

  async function handleSelectView(view: DatabaseViewItem) {
    setActiveViewId(view.id);
    const nextFilters = view.config?.filters ?? [];
    const nextSorts = view.config?.sorts ?? [];
    const nextGroupBy = view.config?.group_by ?? "";
    setFilters(nextFilters);
    setSorts(nextSorts);
    setGroupBy(nextGroupBy);
    await fetchDatabase({
      viewId: view.id,
      filters: nextFilters,
      sorts: nextSorts,
      groupBy: nextGroupBy,
      useQueryEndpoint: true,
    });
  }

  async function persistViewConfig(
    nextFilters: DatabaseFilter[],
    nextSorts: DatabaseSort[],
    nextGroupBy: string,
  ) {
    setFilters(nextFilters);
    setSorts(nextSorts);
    setGroupBy(nextGroupBy);

    if (activeView && !readOnly) {
      const nextConfig: DatabaseViewConfig = {
        ...activeView.config,
        filters: nextFilters,
        sorts: nextSorts,
        group_by: nextGroupBy || undefined,
      };
      await fetch(`/api/databases/${databaseNote.id}/views/${activeView.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: nextConfig }),
      }).catch(() => {});
      setViews((prev) =>
        prev.map((v) => (v.id === activeView.id ? { ...v, config: nextConfig } : v)),
      );
    }

    await fetchDatabase({
      viewId: activeView?.id,
      filters: nextFilters,
      sorts: nextSorts,
      groupBy: nextGroupBy,
      useQueryEndpoint: true,
    });
  }

  async function handleCreateProperty(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !newPropName.trim()) return;
    const options: PropertyOptions = {};
    if (newPropType === "select" || newPropType === "multi_select") {
      options.choices = newPropChoices
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
        .map((label) => ({
          id: label.toLowerCase().replace(/\s+/g, "_"),
          label,
        }));
    } else if (newPropType === "relation" && newPropTargetDb) {
      options.target_database_id = newPropTargetDb;
    }

    const res = await fetch(`/api/databases/${databaseNote.id}/properties`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newPropName.trim(),
        type: newPropType,
        options,
      }),
    });
    if (!res.ok) {
      setError("Failed to create property");
      return;
    }
    setNewPropName("");
    setShowAddProp(false);
    await fetchDatabase({ viewId: activeView?.id, useQueryEndpoint: true });
  }

  async function handleCreateView(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !newViewName.trim()) return;
    const defaultSelect = properties.find((p) => p.type === "select");
    const config: DatabaseViewConfig =
      newViewType === "kanban" && defaultSelect ? { group_by: defaultSelect.id } : {};

    const res = await fetch(`/api/databases/${databaseNote.id}/views`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newViewName.trim(),
        type: newViewType,
        config,
      }),
    });
    if (!res.ok) {
      setError("Failed to create view");
      return;
    }
    const data = (await res.json()) as { view: DatabaseViewItem };
    setNewViewName("");
    setShowAddView(false);
    setViews((prev) => [...prev, data.view]);
    await handleSelectView(data.view);
  }

  async function handleCreateRow(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    const title = newRowTitle.trim() || "Untitled";
    const res = await fetch(`/api/databases/${databaseNote.id}/rows`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body: "" }),
    });
    if (!res.ok) {
      setError("Failed to create row");
      return;
    }
    const data = (await res.json()) as { row: DatabaseRow };
    setNewRowTitle("");
    onRowNoteCreated?.(data.row);
    await fetchDatabase({ viewId: activeView?.id, useQueryEndpoint: true });
  }

  async function handleUpdateRowProperty(rowId: string, propId: string, value: unknown) {
    if (readOnly) return;
    // Optimistic update
    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId ? { ...r, properties: { ...r.properties, [propId]: value } } : r,
      ),
    );
    const res = await fetch(`/api/databases/${databaseNote.id}/rows/${rowId}/properties`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ properties: { [propId]: value } }),
    });
    if (!res.ok) {
      setError("Failed to update property");
      return;
    }
    await fetchDatabase({ viewId: activeView?.id, useQueryEndpoint: true });
  }

  async function handleDeleteRow(rowId: string) {
    if (readOnly) return;
    const res = await fetch(`/api/databases/${databaseNote.id}/rows/${rowId}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Failed to delete row");
      return;
    }
    await fetchDatabase({ viewId: activeView?.id, useQueryEndpoint: true });
  }

  function renderCellEditor(row: DatabaseRow, prop: DatabaseProperty) {
    const val = row.properties?.[prop.id];
    switch (prop.type) {
      case "checkbox":
        return (
          <input
            type="checkbox"
            aria-label={`${row.title} ${prop.name}`}
            checked={Boolean(val)}
            disabled={readOnly}
            onChange={(e) => void handleUpdateRowProperty(row.id, prop.id, e.target.checked)}
          />
        );
      case "number":
        return (
          <input
            type="number"
            aria-label={`${row.title} ${prop.name}`}
            defaultValue={val !== undefined && val !== null ? String(val) : ""}
            readOnly={readOnly}
            onBlur={(e) => {
              const next = e.target.value === "" ? null : Number(e.target.value);
              if (next !== val) {
                void handleUpdateRowProperty(row.id, prop.id, next);
              }
            }}
            className="w-24 rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
          />
        );
      case "date":
        return (
          <input
            type="date"
            aria-label={`${row.title} ${prop.name}`}
            value={typeof val === "string" ? val : ""}
            readOnly={readOnly}
            onChange={(e) => void handleUpdateRowProperty(row.id, prop.id, e.target.value || null)}
            className="rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
          />
        );
      case "select": {
        const choices = prop.options?.choices ?? [];
        return (
          <select
            aria-label={`${row.title} ${prop.name}`}
            value={typeof val === "string" ? val : ""}
            disabled={readOnly}
            onChange={(e) => void handleUpdateRowProperty(row.id, prop.id, e.target.value || null)}
            className="rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
          >
            <option value="">—</option>
            {choices.map((c) => (
              <option key={c.id || c.label} value={c.label}>
                {c.label}
              </option>
            ))}
          </select>
        );
      }
      case "multi_select": {
        const choices = prop.options?.choices ?? [];
        const selected = Array.isArray(val) ? (val as string[]) : [];
        return (
          <div className="flex flex-wrap gap-1">
            {choices.map((c) => {
              const active = selected.includes(c.label);
              return (
                <button
                  key={c.id || c.label}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={active}
                  onClick={() => {
                    const next = active
                      ? selected.filter((x) => x !== c.label)
                      : [...selected, c.label];
                    void handleUpdateRowProperty(row.id, prop.id, next);
                  }}
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${
                    active ? "border-stone-900 bg-stone-900 text-white" : "border-stone-300 text-stone-600"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        );
      }
      case "person":
        return (
          <select
            aria-label={`${row.title} ${prop.name}`}
            value={typeof val === "string" ? val : ""}
            disabled={readOnly}
            onChange={(e) => void handleUpdateRowProperty(row.id, prop.id, e.target.value || null)}
            className="rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
          >
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={m.id} value={m.username}>
                {m.username}
              </option>
            ))}
          </select>
        );
      case "relation": {
        const targetDbId = prop.options?.target_database_id ?? "";
        const targetRows = relationRowsByDb[targetDbId] ?? [];
        const selectedIds = Array.isArray(val) ? (val as string[]) : [];
        const firstId = selectedIds[0] ?? "";
        const linkedRow = targetRows.find((tr) => tr.id === firstId) ?? allNotes.find((n) => n.id === firstId);
        return (
          <div className="flex items-center gap-1">
            <select
              aria-label={`${row.title} ${prop.name}`}
              value={firstId}
              disabled={readOnly}
              onChange={(e) => {
                const next = e.target.value ? [e.target.value] : [];
                void handleUpdateRowProperty(row.id, prop.id, next);
              }}
              className="rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
            >
              <option value="">None</option>
              {targetRows.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.title}
                </option>
              ))}
            </select>
            {linkedRow && (
              <button
                type="button"
                onClick={() => onOpenNote(linkedRow)}
                className="text-[11px] underline opacity-80 hover:opacity-100"
              >
                Open
              </button>
            )}
          </div>
        );
      }
      case "url":
        return (
          <div className="flex items-center gap-1">
            <input
              type="url"
              aria-label={`${row.title} ${prop.name}`}
              defaultValue={typeof val === "string" ? val : ""}
              readOnly={readOnly}
              placeholder="https://…"
              onBlur={(e) => {
                const next = e.target.value.trim() || null;
                if (next !== (val ?? null)) {
                  void handleUpdateRowProperty(row.id, prop.id, next);
                }
              }}
              className="w-36 rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
            />
            {typeof val === "string" && val && (
              <a
                href={val}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] underline"
              >
                ↗
              </a>
            )}
          </div>
        );
      case "text":
      default:
        return (
          <input
            type="text"
            aria-label={`${row.title} ${prop.name}`}
            defaultValue={typeof val === "string" ? val : val != null ? String(val) : ""}
            readOnly={readOnly}
            onBlur={(e) => {
              const next = e.target.value;
              if (next !== (val ?? "")) {
                void handleUpdateRowProperty(row.id, prop.id, next);
              }
            }}
            className="w-36 rounded border border-stone-200 bg-transparent px-2 py-0.5 text-xs"
          />
        );
    }
  }

  // Determine Kanban grouping property
  const kanbanProp = useMemo(() => {
    if (groupBy) {
      const found = properties.find((p) => p.id === groupBy);
      if (found) return found;
    }
    return properties.find((p) => p.type === "select") ?? properties[0] ?? null;
  }, [groupBy, properties]);

  const kanbanColumns = useMemo(() => {
    if (groups && groups.length > 0) {
      return groups;
    }
    if (!kanbanProp) {
      return [{ key: "", label: "All Rows", rows }];
    }
    const choices = kanbanProp.options?.choices ?? [];
    const cols = new Map<string, DatabaseGroup>();
    for (const c of choices) {
      cols.set(c.label, { key: c.label, label: c.label, rows: [] });
    }
    for (const r of rows) {
      const raw = r.properties?.[kanbanProp.id];
      const key = typeof raw === "string" && raw.trim() ? raw.trim() : "";
      const label = key || "Uncategorized";
      if (!cols.has(key)) {
        cols.set(key, { key, label, rows: [] });
      }
      cols.get(key)!.rows.push(r);
    }
    return Array.from(cols.values());
  }, [groups, kanbanProp, rows]);

  const activeViewType: ViewType = activeView?.type ?? "table";

  return (
    <section aria-label="Database" className="flex flex-col gap-4">
      {/* View Tabs & Actions Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b pb-3"
        style={{ borderColor: "var(--ollin-border)" }}
      >
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Database views">
          {views.map((v) => {
            const isSelected = v.id === activeView?.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => void handleSelectView(v)}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  borderColor: "var(--ollin-border)",
                  backgroundColor: isSelected ? "var(--ollin-accent)" : "var(--ollin-surface)",
                  color: isSelected ? "var(--ollin-accent-ink)" : "var(--ollin-ink)",
                }}
              >
                {v.name} ({VIEW_TYPE_LABELS[v.type]})
              </button>
            );
          })}
          {!readOnly && (
            <button
              type="button"
              onClick={() => setShowAddView((prev) => !prev)}
              className="rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:opacity-80"
              style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink-muted)" }}
            >
              + View
            </button>
          )}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddProp((prev) => !prev)}
              className="rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:opacity-80"
              style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
            >
              + Property
            </button>
          </div>
        )}
      </div>

      {/* Add View Form */}
      {showAddView && !readOnly && (
        <form
          onSubmit={(e) => void handleCreateView(e)}
          className="flex flex-wrap items-center gap-2 rounded-lg border p-3"
          style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-surface)" }}
        >
          <input
            type="text"
            aria-label="New view name"
            placeholder="View name…"
            value={newViewName}
            onChange={(e) => setNewViewName(e.target.value)}
            className="rounded border px-2.5 py-1 text-xs"
          />
          <select
            aria-label="New view type"
            value={newViewType}
            onChange={(e) => setNewViewType(e.target.value as ViewType)}
            className="rounded border px-2.5 py-1 text-xs"
          >
            {(Object.keys(VIEW_TYPE_LABELS) as ViewType[]).map((vt) => (
              <option key={vt} value={vt}>
                {VIEW_TYPE_LABELS[vt]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-lg px-3 py-1 text-xs font-medium"
            style={{ backgroundColor: "var(--ollin-accent)", color: "var(--ollin-accent-ink)" }}
          >
            Create View
          </button>
        </form>
      )}

      {/* Add Property Form */}
      {showAddProp && !readOnly && (
        <form
          onSubmit={(e) => void handleCreateProperty(e)}
          className="flex flex-wrap items-center gap-2 rounded-lg border p-3"
          style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-surface)" }}
        >
          <input
            type="text"
            aria-label="Property name"
            placeholder="Property name…"
            value={newPropName}
            onChange={(e) => setNewPropName(e.target.value)}
            className="rounded border px-2.5 py-1 text-xs"
          />
          <select
            aria-label="Property type"
            value={newPropType}
            onChange={(e) => setNewPropType(e.target.value as PropertyType)}
            className="rounded border px-2.5 py-1 text-xs"
          >
            {(Object.keys(PROPERTY_TYPE_LABELS) as PropertyType[]).map((pt) => (
              <option key={pt} value={pt}>
                {PROPERTY_TYPE_LABELS[pt]}
              </option>
            ))}
          </select>
          {(newPropType === "select" || newPropType === "multi_select") && (
            <input
              type="text"
              aria-label="Select choices"
              placeholder="Choices (comma-separated)"
              value={newPropChoices}
              onChange={(e) => setNewPropChoices(e.target.value)}
              className="rounded border px-2.5 py-1 text-xs"
            />
          )}
          {newPropType === "relation" && (
            <select
              aria-label="Target database"
              value={newPropTargetDb}
              onChange={(e) => setNewPropTargetDb(e.target.value)}
              className="rounded border px-2.5 py-1 text-xs"
            >
              <option value="">Select target database…</option>
              {otherDatabases.map((db) => (
                <option key={db.id} value={db.id}>
                  {db.title}
                </option>
              ))}
            </select>
          )}
          <button
            type="submit"
            className="rounded-lg px-3 py-1 text-xs font-medium"
            style={{ backgroundColor: "var(--ollin-accent)", color: "var(--ollin-accent-ink)" }}
          >
            Add Property
          </button>
        </form>
      )}

      {/* Multi-Filter, Multi-Sort, and Group By Controls */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() =>
            void persistViewConfig(
              [...filters, { property_id: properties[0]?.id ?? "title", operator: "contains", value: "" }],
              sorts,
              groupBy,
            )
          }
          className="rounded border px-2 py-1 hover:opacity-80"
          style={{ borderColor: "var(--ollin-border)" }}
        >
          + Filter
        </button>

        <button
          type="button"
          onClick={() =>
            void persistViewConfig(
              filters,
              [...sorts, { property_id: properties[0]?.id ?? "title", direction: "asc" }],
              groupBy,
            )
          }
          className="rounded border px-2 py-1 hover:opacity-80"
          style={{ borderColor: "var(--ollin-border)" }}
        >
          + Sort
        </button>

        <label className="flex items-center gap-1">
          <span style={{ color: "var(--ollin-ink-muted)" }}>Group by:</span>
          <select
            aria-label="Group by property"
            value={groupBy}
            onChange={(e) => void persistViewConfig(filters, sorts, e.target.value)}
            className="rounded border px-2 py-1 text-xs"
            style={{ borderColor: "var(--ollin-border)" }}
          >
            <option value="">None</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Active Filter Rules */}
      {filters.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {filters.map((f, idx) => (
            <div
              key={`${activeViewId}-${idx}`}
              className="flex items-center gap-1 rounded-lg border px-2 py-1 text-xs"
              style={{ borderColor: "var(--ollin-border)" }}
            >
              <select
                aria-label={`Filter property ${idx + 1}`}
                value={f.property_id}
                onChange={(e) => {
                  const next = filters.map((item, i) =>
                    i === idx ? { ...item, property_id: e.target.value } : item,
                  );
                  void persistViewConfig(next, sorts, groupBy);
                }}
                className="bg-transparent"
              >
                <option value="title">Title</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={`Filter operator ${idx + 1}`}
                value={f.operator}
                onChange={(e) => {
                  const next = filters.map((item, i) =>
                    i === idx ? { ...item, operator: e.target.value } : item,
                  );
                  void persistViewConfig(next, sorts, groupBy);
                }}
                className="bg-transparent"
              >
                <option value="equals">equals</option>
                <option value="not_equals">not equals</option>
                <option value="contains">contains</option>
                <option value="gt">&gt;</option>
                <option value="lt">&lt;</option>
                <option value="gte">&gt;=</option>
                <option value="lte">&lt;=</option>
                <option value="is_empty">is empty</option>
                <option value="is_not_empty">is not empty</option>
              </select>
              {f.operator !== "is_empty" && f.operator !== "is_not_empty" && (
                <input
                  type="text"
                  aria-label={`Filter value ${idx + 1}`}
                  defaultValue={f.value != null ? String(f.value) : ""}
                  onBlur={(e) => {
                    const next = filters.map((item, i) =>
                      i === idx ? { ...item, value: e.target.value } : item,
                    );
                    void persistViewConfig(next, sorts, groupBy);
                  }}
                  className="w-24 rounded border px-1.5 py-0.5 text-xs"
                />
              )}
              <button
                type="button"
                aria-label={`Remove filter ${idx + 1}`}
                onClick={() =>
                  void persistViewConfig(
                    filters.filter((_, i) => i !== idx),
                    sorts,
                    groupBy,
                  )
                }
                className="px-1 opacity-60 hover:opacity-100"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Active Sort Rules */}
      {sorts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {sorts.map((s, idx) => (
            <div
              key={idx}
              className="flex items-center gap-1 rounded-lg border px-2 py-1 text-xs"
              style={{ borderColor: "var(--ollin-border)" }}
            >
              <select
                aria-label={`Sort property ${idx + 1}`}
                value={s.property_id}
                onChange={(e) => {
                  const next = sorts.map((item, i) =>
                    i === idx ? { ...item, property_id: e.target.value } : item,
                  );
                  void persistViewConfig(filters, next, groupBy);
                }}
                className="bg-transparent"
              >
                <option value="title">Title</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={`Sort direction ${idx + 1}`}
                value={s.direction}
                onChange={(e) => {
                  const next = sorts.map((item, i) =>
                    i === idx ? { ...item, direction: e.target.value as "asc" | "desc" } : item,
                  );
                  void persistViewConfig(filters, next, groupBy);
                }}
                className="bg-transparent"
              >
                <option value="asc">Asc</option>
                <option value="desc">Desc</option>
              </select>
              <button
                type="button"
                aria-label={`Remove sort ${idx + 1}`}
                onClick={() =>
                  void persistViewConfig(
                    filters,
                    sorts.filter((_, i) => i !== idx),
                    groupBy,
                  )
                }
                className="px-1 opacity-60 hover:opacity-100"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
          Loading database…
        </p>
      ) : (
        <>
          {/* TABLE VIEW */}
          {activeViewType === "table" && (
            <div className="flex flex-col gap-3">
              {(groupBy && groups && groups.length > 0
                ? groups
                : [{ key: "__all", label: "", rows }]
              ).map((grp) => (
                <div key={grp.key || "__uncat"} className="flex flex-col gap-1">
                  {grp.label && (
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span>{grp.label}</span>
                      <span style={{ color: "var(--ollin-ink-muted)" }}>{grp.rows.length}</span>
                    </div>
                  )}
                  <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--ollin-border)" }}>
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b" style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-surface)" }}>
                          <th className="px-3 py-2 font-semibold">Title</th>
                          {properties.map((p) => (
                            <th key={p.id} className="px-3 py-2 font-semibold">
                              {p.name}
                            </th>
                          ))}
                          {!readOnly && <th className="px-3 py-2 font-semibold">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {grp.rows.map((row) => (
                          <tr key={row.id} className="border-b last:border-b-0" style={{ borderColor: "var(--ollin-border)" }}>
                            <td className="px-3 py-2 font-medium">
                              <button
                                type="button"
                                onClick={() => onOpenNote(row)}
                                className="text-left underline-offset-2 hover:underline"
                                style={{ color: "var(--ollin-ink)" }}
                              >
                                {row.title}
                              </button>
                            </td>
                            {properties.map((p) => (
                              <td key={p.id} className="px-3 py-2">
                                {renderCellEditor(row, p)}
                              </td>
                            ))}
                            {!readOnly && (
                              <td className="px-3 py-2">
                                <button
                                  type="button"
                                  aria-label={`Delete row ${row.title}`}
                                  onClick={() => void handleDeleteRow(row.id)}
                                  className="text-xs text-red-600 hover:underline"
                                >
                                  Delete
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                        {grp.rows.length === 0 && (
                          <tr>
                            <td
                              colSpan={properties.length + (readOnly ? 1 : 2)}
                              className="px-3 py-4 text-center"
                              style={{ color: "var(--ollin-ink-muted)" }}
                            >
                              No rows yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* KANBAN VIEW */}
          {activeViewType === "kanban" && (
            <div className="flex gap-3 overflow-x-auto pb-2" aria-label="Kanban view">
              {kanbanColumns.map((col) => (
                <div
                  key={col.key || "__uncategorized"}
                  data-kanban-column={col.label}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (draggedRowId && kanbanProp && !readOnly) {
                      const nextVal =
                        kanbanProp.type === "checkbox"
                          ? col.key === "true"
                          : col.key || null;
                      void handleUpdateRowProperty(draggedRowId, kanbanProp.id, nextVal);
                      setDraggedRowId(null);
                    }
                  }}
                  className="flex w-64 shrink-0 flex-col gap-2 rounded-xl border p-3"
                  style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-surface)" }}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{col.label}</span>
                    <span style={{ color: "var(--ollin-ink-muted)" }}>{col.rows.length}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {col.rows.map((row) => (
                      <div
                        key={row.id}
                        draggable={!readOnly}
                        onDragStart={() => setDraggedRowId(row.id)}
                        className="flex flex-col gap-1.5 rounded-lg border p-2.5 text-xs shadow-sm"
                        style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-bg)" }}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenNote(row)}
                          className="text-left font-medium hover:underline"
                        >
                          {row.title}
                        </button>
                        {kanbanProp && !readOnly && (
                          <select
                            aria-label={`Move ${row.title} status`}
                            value={
                              kanbanProp.type === "checkbox"
                                ? String(Boolean(row.properties?.[kanbanProp.id]))
                                : typeof row.properties?.[kanbanProp.id] === "string"
                                  ? (row.properties[kanbanProp.id] as string)
                                  : ""
                            }
                            onChange={(e) => {
                              const nextVal =
                                kanbanProp.type === "checkbox"
                                  ? e.target.value === "true"
                                  : e.target.value || null;
                              void handleUpdateRowProperty(row.id, kanbanProp.id, nextVal);
                            }}
                            className="rounded border border-stone-200 bg-transparent px-1.5 py-0.5 text-[11px]"
                          >
                            {kanbanProp.type === "checkbox" ? (
                              <>
                                <option value="true">Checked</option>
                                <option value="false">Unchecked</option>
                              </>
                            ) : (
                              <>
                                <option value="">Uncategorized</option>
                                {(kanbanProp.options?.choices ?? []).map((c) => (
                                  <option key={c.id || c.label} value={c.label}>
                                    {c.label}
                                  </option>
                                ))}
                              </>
                            )}
                          </select>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* GALLERY VIEW */}
          {activeViewType === "gallery" && (
            <div className="flex flex-col gap-4" aria-label="Database gallery">
              {(groupBy && groups && groups.length > 0
                ? groups
                : [{ key: "__all", label: "", rows }]
              ).map((grp) => (
                <div key={grp.key || "__uncat"} className="flex flex-col gap-2">
                  {grp.label && (
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span>{grp.label}</span>
                      <span style={{ color: "var(--ollin-ink-muted)" }}>{grp.rows.length}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {grp.rows.map((row) => {
                      const urlProp = properties.find((p) => p.type === "url");
                      const coverUrl = urlProp ? row.properties?.[urlProp.id] : null;
                      const isImageUrl =
                        typeof coverUrl === "string" &&
                        (/^\/api\/attachments\//.test(coverUrl) ||
                          /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(coverUrl));
                      return (
                        <article
                          key={row.id}
                          className="flex flex-col justify-between gap-2 rounded-xl border p-3"
                          style={{ borderColor: "var(--ollin-border)", backgroundColor: "var(--ollin-surface)" }}
                        >
                          <div
                            className="flex h-24 items-center justify-center overflow-hidden rounded-lg border text-xs"
                            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink-muted)" }}
                          >
                            {isImageUrl ? (
                              <img
                                src={coverUrl}
                                alt={`${row.title} cover`}
                                className="h-full w-full object-cover"
                              />
                            ) : typeof coverUrl === "string" && coverUrl ? (
                              <span className="truncate px-2">{coverUrl}</span>
                            ) : (
                              <span className="line-clamp-3 px-2">
                                {row.body ? row.body.slice(0, 120) : "Empty Note"}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenNote(row)}
                            className="text-left text-sm font-semibold hover:underline"
                          >
                            {row.title}
                          </button>
                          <div className="flex flex-col gap-1">
                            {properties.slice(0, 3).map((p) => (
                              <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                                <span style={{ color: "var(--ollin-ink-muted)" }}>{p.name}</span>
                                {renderCellEditor(row, p)}
                              </div>
                            ))}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* LIST VIEW */}
          {activeViewType === "list" && (
            <div className="flex flex-col gap-3" aria-label="Database list">
              {(groupBy && groups && groups.length > 0
                ? groups
                : [{ key: "__all", label: "", rows }]
              ).map((grp) => (
                <div key={grp.key || "__uncat"} className="flex flex-col gap-1">
                  {grp.label && (
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span>{grp.label}</span>
                      <span style={{ color: "var(--ollin-ink-muted)" }}>{grp.rows.length}</span>
                    </div>
                  )}
                  <ul className="flex flex-col divide-y rounded-xl border" style={{ borderColor: "var(--ollin-border)" }}>
                    {grp.rows.map((row) => (
                      <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs">
                        <button
                          type="button"
                          onClick={() => onOpenNote(row)}
                          className="font-medium hover:underline"
                        >
                          {row.title}
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                          {properties.map((p) => (
                            <div key={p.id} className="flex items-center gap-1">
                              <span style={{ color: "var(--ollin-ink-muted)" }}>{p.name}:</span>
                              {renderCellEditor(row, p)}
                            </div>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* Add New Row Form */}
          {!readOnly && (
            <form onSubmit={(e) => void handleCreateRow(e)} className="flex items-center gap-2">
              <input
                type="text"
                aria-label="New row title"
                placeholder="New row title…"
                value={newRowTitle}
                onChange={(e) => setNewRowTitle(e.target.value)}
                className="rounded-lg border px-3 py-1.5 text-xs"
                style={{ borderColor: "var(--ollin-border)" }}
              />
              <button
                type="submit"
                className="rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: "var(--ollin-accent)", color: "var(--ollin-accent-ink)" }}
              >
                + New Row
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
