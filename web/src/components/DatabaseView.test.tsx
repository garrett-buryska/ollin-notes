import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

afterEach(() => {
  vi.restoreAllMocks();
});

function createDatabaseFetchMock() {
  const dbNote = {
    id: "db-tasks-1",
    owner_id: "alice-1",
    owner_username: "alice",
    title: "Tasks DB",
    body: "",
    kind: "database",
    space: "household",
    visibility: "household_edit",
    tags: [],
    created_at: "2026-12-06T00:00:00Z",
    updated_at: "2026-12-06T00:00:00Z",
  };

  const projectsDb = {
    id: "db-projects-1",
    owner_id: "alice-1",
    owner_username: "alice",
    title: "Projects DB",
    body: "",
    kind: "database",
    space: "household",
    visibility: "household_edit",
    tags: [],
    created_at: "2026-12-06T00:00:00Z",
    updated_at: "2026-12-06T00:00:00Z",
  };

  const projectRow = {
    id: "note-proj-1",
    owner_id: "alice-1",
    owner_username: "alice",
    title: "Kitchen Remodel",
    body: "<p>Full kitchen remodel plan</p>",
    kind: "document",
    space: "household",
    parent_database_id: "db-projects-1",
    visibility: "household_edit",
    tags: [],
    created_at: "2026-12-06T00:00:00Z",
    updated_at: "2026-12-06T00:00:00Z",
    properties: {},
  };

  const properties = [
    {
      id: "prop-status",
      database_id: "db-tasks-1",
      name: "Status",
      type: "select",
      options: {
        choices: [
          { id: "todo", label: "Todo" },
          { id: "doing", label: "Doing" },
          { id: "done", label: "Done" },
        ],
      },
      sort_order: 0,
    },
    {
      id: "prop-points",
      database_id: "db-tasks-1",
      name: "Points",
      type: "number",
      options: {},
      sort_order: 1,
    },
    {
      id: "prop-project",
      database_id: "db-tasks-1",
      name: "Project",
      type: "relation",
      options: { target_database_id: "db-projects-1" },
      sort_order: 2,
    },
  ];

  const views = [
    {
      id: "view-table",
      database_id: "db-tasks-1",
      name: "Main Table",
      type: "table",
      config: {},
      sort_order: 0,
    },
    {
      id: "view-kanban",
      database_id: "db-tasks-1",
      name: "Board",
      type: "kanban",
      config: { group_by: "prop-status" },
      sort_order: 1,
    },
    {
      id: "view-gallery",
      database_id: "db-tasks-1",
      name: "Cards",
      type: "gallery",
      config: {},
      sort_order: 2,
    },
    {
      id: "view-list",
      database_id: "db-tasks-1",
      name: "Compact",
      type: "list",
      config: {},
      sort_order: 3,
    },
  ];

  const rows: Array<Record<string, unknown> & { id: string; title: string; properties: Record<string, unknown> }> = [
    {
      id: "note-row-1",
      owner_id: "alice-1",
      owner_username: "alice",
      title: "Paint walls",
      body: "<p>Use satin white paint</p>",
      kind: "document",
      space: "household",
      parent_database_id: "db-tasks-1",
      visibility: "household_edit",
      tags: [],
      created_at: "2026-12-06T00:00:00Z",
      updated_at: "2026-12-06T00:00:00Z",
      properties: {
        "prop-status": "Todo",
        "prop-points": 5,
        "prop-project": ["note-proj-1"],
      },
    },
    {
      id: "note-row-2",
      owner_id: "alice-1",
      owner_username: "alice",
      title: "Install lights",
      body: "<p>Check dimmer switch</p>",
      kind: "document",
      space: "household",
      parent_database_id: "db-tasks-1",
      visibility: "household_edit",
      tags: [],
      created_at: "2026-12-06T00:00:00Z",
      updated_at: "2026-12-06T00:00:00Z",
      properties: {
        "prop-status": "Doing",
        "prop-points": 8,
      },
    },
  ];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";

    if (url.startsWith("/api/notes") && method === "GET") {
      return new Response(
        JSON.stringify({ notes: [dbNote, projectsDb, ...rows, projectRow] }),
        { status: 200 },
      );
    }
    if (url === "/api/notebooks" && method === "GET") {
      return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
    }
    if (url === "/api/members" && method === "GET") {
      return new Response(
        JSON.stringify({ members: [{ id: "alice-1", username: "alice", role: "member" }] }),
        { status: 200 },
      );
    }
    if (url === "/api/appearance" && method === "GET") {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.includes("/backlinks") && method === "GET") {
      return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
    }

    if (url.startsWith("/api/databases/db-projects-1") && method === "GET") {
      return new Response(
        JSON.stringify({
          database: projectsDb,
          properties: [],
          views: [],
          rows: [projectRow],
        }),
        { status: 200 },
      );
    }

    if (url.startsWith("/api/databases/db-tasks-1") && method === "GET") {
      return new Response(
        JSON.stringify({ database: dbNote, properties, views, rows }),
        { status: 200 },
      );
    }

    if (url === "/api/databases/db-tasks-1/query" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        filters?: Array<{ property_id: string; operator: string; value?: unknown }>;
        sorts?: Array<{ property_id: string; direction: string }>;
        group_by?: string;
      };
      let result = [...rows];
      for (const f of body.filters ?? []) {
        if (f.operator === "equals" && f.value !== undefined && f.value !== "") {
          result = result.filter(
            (r) => String(r.properties[f.property_id] ?? "") === String(f.value),
          );
        }
      }
      if (body.sorts?.length) {
        const s = body.sorts[0];
        result.sort((a, b) => {
          const av = s.property_id === "title" ? a.title : Number(a.properties[s.property_id] ?? 0);
          const bv = s.property_id === "title" ? b.title : Number(b.properties[s.property_id] ?? 0);
          if (av < bv) return s.direction === "desc" ? 1 : -1;
          if (av > bv) return s.direction === "desc" ? -1 : 1;
          return 0;
        });
      }
      const groups = body.group_by
        ? ["Todo", "Doing", "Done"].map((label) => ({
            key: label,
            label,
            rows: result.filter((r) => r.properties[body.group_by!] === label),
          }))
        : null;
      return new Response(
        JSON.stringify({ database: dbNote, properties, views, rows: result, groups }),
        { status: 200 },
      );
    }

    if (url === "/api/databases/db-tasks-1/properties" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        name: string;
        type: "text" | "number" | "select" | "checkbox";
        options?: Record<string, unknown>;
      };
      const created = {
        id: `prop-${properties.length + 1}`,
        database_id: "db-tasks-1",
        name: body.name,
        type: body.type,
        options: body.options ?? {},
        sort_order: properties.length,
      };
      properties.push(created as never);
      return new Response(JSON.stringify({ property: created }), { status: 201 });
    }

    if (url.startsWith("/api/databases/db-tasks-1/views/") && method === "PATCH") {
      const viewId = url.split("/").pop();
      const body = JSON.parse(String(init?.body ?? "{}")) as { config: Record<string, unknown> };
      const view = views.find((v) => v.id === viewId);
      if (view) {
        view.config = body.config as never;
      }
      return new Response(JSON.stringify({ view }), { status: 200 });
    }

    if (url.match(/\/api\/databases\/db-tasks-1\/rows\/[^/]+\/properties$/) && method === "PATCH") {
      const rowId = url.split("/")[5];
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        properties: Record<string, unknown>;
      };
      const row = rows.find((r) => r.id === rowId);
      if (row) {
        row.properties = { ...row.properties, ...body.properties };
      }
      return new Response(JSON.stringify({ row }), { status: 200 });
    }

    return new Response(JSON.stringify({ error: `Unhandled ${method} ${url}` }), { status: 404 });
  });

  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, rows };
}

describe("DatabaseView inside NotesView", () => {
  it("renders Table, Kanban, Gallery, and List views, updates Kanban status live, and supports typed property creation", async () => {
    const user = userEvent.setup();
    const { fetchMock } = createDatabaseFetchMock();

    render(<NotesView currentMemberId="alice-1" currentMemberRole="member" />);

    // Select Tasks DB in sidebar (appears as button in sidebar)
    const dbButton = await screen.findByRole("button", { name: /Tasks DB/i });
    await user.click(dbButton);

    // Table view renders rows and typed properties
    await screen.findByRole("button", { name: "Paint walls" });
    expect(screen.getByRole("button", { name: "Install lights" })).toBeInTheDocument();

    // Add a new Checkbox property "Reviewed"
    await user.click(screen.getByRole("button", { name: "+ Property" }));
    await user.type(screen.getByLabelText("Property name"), "Reviewed");
    await user.selectOptions(screen.getByLabelText("Property type"), "checkbox");
    await user.click(screen.getByRole("button", { name: "Add Property" }));

    await waitFor(() => {
      expect(screen.getByRole("columnheader", { name: "Reviewed" })).toBeInTheDocument();
    });

    // Switch to Kanban view and move "Paint walls" from Todo -> Doing
    await user.click(screen.getByRole("tab", { name: /Board \(Kanban\)/i }));
    const kanban = await screen.findByLabelText("Kanban view");
    expect(within(kanban).getByText("Todo", { selector: "span" })).toBeInTheDocument();
    expect(within(kanban).getByText("Doing", { selector: "span" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Move Paint walls status"), "Doing");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/databases/db-tasks-1/rows/note-row-1/properties",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ properties: { "prop-status": "Doing" } }),
        }),
      );
    });

    // Switch to Gallery and List views
    await user.click(screen.getByRole("tab", { name: /Cards \(Gallery\)/i }));
    expect(await screen.findByLabelText("Database gallery")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Compact \(List\)/i }));
    expect(await screen.findByLabelText("Database list")).toBeInTheDocument();
  });

  it("applies multi-filter and multi-sort queries and opens a Database row as a rich Document Note", async () => {
    const user = userEvent.setup();
    const { fetchMock } = createDatabaseFetchMock();

    render(<NotesView currentMemberId="alice-1" currentMemberRole="member" />);
    await user.click(await screen.findByRole("button", { name: /Tasks DB/i }));
    await screen.findByRole("button", { name: "Paint walls" });

    // Add a filter for Status = Doing and a Sort by Points desc + Group by Status
    await user.click(screen.getByRole("button", { name: "+ Filter" }));
    await user.selectOptions(screen.getByLabelText("Filter operator 1"), "equals");
    const filterInput = screen.getByLabelText("Filter value 1");
    await user.type(filterInput, "Doing");
    await user.tab();

    await user.click(screen.getByRole("button", { name: "+ Sort" }));
    await user.selectOptions(screen.getByLabelText("Sort direction 1"), "desc");
    await user.selectOptions(screen.getByLabelText("Group by property"), "prop-status");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/databases/db-tasks-1/query",
        expect.objectContaining({ method: "POST" }),
      );
    });

    // Click row "Install lights" to open its underlying Note in the rich Document editor
    await user.click(screen.getByRole("button", { name: "Install lights" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Note title")).toHaveValue("Install lights");
    });
    expect(screen.getByRole("button", { name: /← Back to Tasks DB/i })).toBeInTheDocument();

    // Navigate back to the Database
    await user.click(screen.getByRole("button", { name: /← Back to Tasks DB/i }));
    expect(await screen.findByLabelText("Database")).toBeInTheDocument();
  });
});
