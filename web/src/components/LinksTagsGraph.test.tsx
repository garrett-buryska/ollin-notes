import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

describe("Hierarchical Tags, Wiki-links, Backlinks & Graph View", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a collapsible hierarchical tag tree in the sidebar and backlinks for the active note", async () => {
    const noteA = {
      id: "note-a",
      owner_id: "m-1",
      title: "Project Hub",
      body: "Hub body",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: ["work/ollin", "work/design"],
      created_at: "2026-12-06T10:00:00Z",
      updated_at: "2026-12-06T10:00:00Z",
    };
    const noteB = {
      id: "note-b",
      owner_id: "m-1",
      title: "Architecture Spec",
      body: "Links to [[Project Hub]]",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: ["work/ollin"],
      created_at: "2026-12-06T10:05:00Z",
      updated_at: "2026-12-06T10:05:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/notes") {
        return new Response(JSON.stringify({ notes: [noteA, noteB] }), { status: 200 });
      }
      if (url === "/api/notes?tag=work%2Follin" || url === "/api/notes?tag=work/ollin") {
        return new Response(JSON.stringify({ notes: [noteA, noteB] }), { status: 200 });
      }
      if (url === "/api/notebooks") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url === "/api/notes/note-a/backlinks") {
        return new Response(
          JSON.stringify({
            backlinks: [
              {
                id: "note-b",
                title: "Architecture Spec",
                kind: "document",
                space: "private",
                visibility: "private",
                owner_username: "alice",
                snippet: "Links to [[Project Hub]]",
                updated_at: "2026-12-06T10:05:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "/api/notes/note-b/backlinks") {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    // Hierarchical tag tree shows parent "work" and children "ollin" / "design"
    expect(await screen.findByRole("button", { name: "Filter by tag work" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter by tag work/ollin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter by tag work/design" })).toBeInTheDocument();

    // Collapsing "work" hides its child tags
    await user.click(screen.getByRole("button", { name: "Collapse tag work" }));
    expect(screen.queryByRole("button", { name: "Filter by tag work/ollin" })).not.toBeInTheDocument();

    // Expanding "work" shows them again and clicking child filters by work/ollin
    await user.click(screen.getByRole("button", { name: "Expand tag work" }));
    await user.click(screen.getByRole("button", { name: "Filter by tag work/ollin" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/notes\?tag=work(%2F|\/)ollin/i),
        expect.anything(),
      );
    });

    // Backlinks panel lists "Architecture Spec" referencing "Project Hub", and clicking navigates to it
    const backlinkBtn = await screen.findByRole("button", { name: /Architecture Spec.*Links to \[\[Project Hub\]\]/i });
    await user.click(backlinkBtn);
    await waitFor(() => {
      expect(screen.getByLabelText(/note title/i)).toHaveValue("Architecture Spec");
    });
  });

  it("navigates to an existing note or creates a missing note when clicking a [[Wiki-link]]", async () => {
    const noteA = {
      id: "note-a",
      owner_id: "m-1",
      title: "Start Note",
      body: "Jump to [[Existing Target]] or [[Brand New Note]].",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T10:00:00Z",
      updated_at: "2026-12-06T10:00:00Z",
    };
    const noteB = {
      id: "note-b",
      owner_id: "m-1",
      title: "Existing Target",
      body: "You arrived at existing target.",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T10:05:00Z",
      updated_at: "2026-12-06T10:05:00Z",
    };
    const createdNote = {
      id: "note-c",
      owner_id: "m-1",
      title: "Brand New Note",
      body: "",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T10:10:00Z",
      updated_at: "2026-12-06T10:10:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/notes" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ notes: [noteA, noteB] }), { status: 200 });
      }
      if (url === "/api/notes" && init?.method === "POST") {
        return new Response(JSON.stringify({ note: createdNote }), { status: 201 });
      }
      if (url === "/api/notebooks") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url.endsWith("/backlinks")) {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    // Wait for Start Note to load and render [[Existing Target]] wiki-link button
    const existingLink = await screen.findByRole("button", { name: /\[\[Existing Target\]\]/i });
    await user.click(existingLink);

    await waitFor(() => {
      expect(screen.getByLabelText(/note title/i)).toHaveValue("Existing Target");
    });

    // Go back to Start Note and click [[Brand New Note]] -> creates it via POST /api/notes
    await user.click(screen.getByRole("button", { name: /Start Note/i }));
    const newLink = await screen.findByRole("button", { name: /\[\[Brand New Note\]\]/i });
    await user.click(newLink);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes",
        expect.objectContaining({ method: "POST" }),
      );
      expect(screen.getByLabelText(/note title/i)).toHaveValue("Brand New Note");
    });
  });

  it("opens Graph View, fetches /api/graph with filters, and opens a note when clicking a node", async () => {
    const noteA = {
      id: "note-a",
      owner_id: "m-1",
      title: "Alpha Note",
      body: "Links to [[Beta Note]]",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: ["research"],
      created_at: "2026-12-06T10:00:00Z",
      updated_at: "2026-12-06T10:00:00Z",
    };
    const noteB = {
      id: "note-b",
      owner_id: "m-1",
      title: "Beta Note",
      body: "Target body",
      kind: "document",
      space: "household",
      visibility: "household_view",
      tags: ["research"],
      created_at: "2026-12-06T10:05:00Z",
      updated_at: "2026-12-06T10:05:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/notes") {
        return new Response(JSON.stringify({ notes: [noteA, noteB] }), { status: 200 });
      }
      if (url === "/api/notebooks") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url.startsWith("/api/graph")) {
        return new Response(
          JSON.stringify({
            nodes: [
              { id: "note-a", title: "Alpha Note", kind: "document", space: "private", visibility: "private", tags: ["research"], link_count: 1 },
              { id: "note-b", title: "Beta Note", kind: "document", space: "household", visibility: "household_view", tags: ["research"], link_count: 1 },
            ],
            edges: [{ source: "note-a", target: "note-b" }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/backlinks")) {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByLabelText(/note title/i)).toHaveValue("Alpha Note");

    await user.click(screen.getByRole("button", { name: /^graph$/i }));

    expect(await screen.findByRole("region", { name: /knowledge graph/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/knowledge graph canvas/i)).toBeInTheDocument();

    // Filter by space
    await user.selectOptions(screen.getByLabelText(/filter graph by space/i), "household");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/graph?space=household"),
        expect.anything(),
      );
    });

    // Click node in Graph View to open Beta Note
    await user.click(screen.getByRole("button", { name: /Open note Beta Note/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/note title/i)).toHaveValue("Beta Note");
    });
  });

  it("opens Wiki-link autocomplete when typing [[ in the editor and inserts the selected Note", async () => {
    const noteA = {
      id: "note-a",
      owner_id: "m-1",
      title: "Daily Journal",
      body: "",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T10:00:00Z",
      updated_at: "2026-12-06T10:00:00Z",
    };
    const noteB = {
      id: "note-b",
      owner_id: "m-1",
      title: "Reading List",
      body: "Books",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T10:05:00Z",
      updated_at: "2026-12-06T10:05:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/notes") {
        return new Response(JSON.stringify({ notes: [noteA, noteB] }), { status: 200 });
      }
      if (url === "/api/notebooks") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url.endsWith("/backlinks")) {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByLabelText(/note title/i)).toHaveValue("Daily Journal");

    const editorEl = document.querySelector(".ProseMirror") as HTMLElement;
    expect(editorEl).toBeTruthy();
    await user.click(editorEl);
    await user.keyboard("[[[[Read");

    const listbox = await screen.findByRole("listbox", { name: /wiki-link suggestions/i });
    expect(listbox).toBeInTheDocument();

    const option = screen.getByRole("option", { name: /Reading List/i });
    await user.pointer({ target: option, keys: "[MouseLeft]" });

    expect(await screen.findByRole("button", { name: /\[\[Reading List\]\]/i })).toBeInTheDocument();
  });
});
