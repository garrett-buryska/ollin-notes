import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

function emptyNotebooksResponse() {
  return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
}

function emptyBacklinksResponse() {
  return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
}

describe("NotesView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads private notes, creates a new note, and saves it", async () => {
    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                title: "Existing Note",
                body: "# Hello\n\nSome **bold** text.",
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // POST /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-2",
              owner_id: "m-1",
              title: "Packing List",
              body: "- [ ] Passport",
              visibility: "private",
              created_at: "2026-12-05T12:05:00Z",
              updated_at: "2026-12-05T12:05:00Z",
            },
          }),
          { status: 201 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByText("Existing Note")).toBeInTheDocument();
    expect(screen.getAllByText("Private").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /new note/i }));
    const titleInput = screen.getByLabelText(/note title/i);
    await user.clear(titleInput);
    await user.type(titleInput, "Packing List");

    // Switch to Raw Markdown to enter checklist markdown directly and verify toggle
    await user.click(screen.getByRole("button", { name: /raw markdown/i }));
    const rawTextarea = screen.getByLabelText(/raw markdown/i);
    await user.clear(rawTextarea);
    await user.type(rawTextarea, "- [[ ] Passport");

    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
        }),
      );
    });
    expect(await screen.findByRole("button", { name: /packing list/i })).toBeInTheDocument();
  });

  it("round-trips Markdown between WYSIWYG editor and Raw Markdown view and updates note", async () => {
    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                title: "Recipe",
                body: "## Ingredients\n\n* **Flour**\n* *Sugar*",
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // PUT /api/notes/note-1
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-1",
              owner_id: "m-1",
              title: "Recipe Updated",
              body: "## Ingredients\n\n- **Flour**\n- *Sugar*\n- [ ] Bake",
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:10:00Z",
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByDisplayValue("Recipe")).toBeInTheDocument();
    // Formatting toolbar buttons should be visible in WYSIWYG mode
    expect(screen.getByRole("button", { name: /^bold$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^italic$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^checklist$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^link$/i })).toBeInTheDocument();

    // Toggle to Raw Markdown and verify TipTap serialized the loaded Markdown
    await user.click(screen.getByRole("button", { name: /raw markdown/i }));
    const rawTextarea = screen.getByLabelText(/raw markdown/i) as HTMLTextAreaElement;
    expect(rawTextarea.value).toContain("## Ingredients");
    expect(rawTextarea.value).toContain("**Flour**");

    // Edit raw markdown and toggle back to Rich Text
    await user.clear(rawTextarea);
    await user.type(rawTextarea, "## Ingredients\n\n- **Flour**\n- *Sugar*\n- [[ ] Bake");
    await user.click(screen.getByRole("button", { name: /rich text/i }));

    // Toggle back to Raw Markdown again to confirm round-trip through TipTap
    await user.click(screen.getByRole("button", { name: /raw markdown/i }));
    expect((screen.getByLabelText(/raw markdown/i) as HTMLTextAreaElement).value).toContain("- [ ] Bake");

    const titleInput = screen.getByLabelText(/note title/i);
    await user.clear(titleInput);
    await user.type(titleInput, "Recipe Updated");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-1",
        expect.objectContaining({
          method: "PUT",
          credentials: "same-origin",
        }),
      );
    });
  });

  it("deletes a note only after confirmation", async () => {
    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                title: "Temporary Note",
                body: "Delete me",
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // DELETE /api/notes/note-1
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByDisplayValue("Temporary Note")).toBeInTheDocument();

    // First click opens confirmation prompt; cancel aborts deletion
    await user.click(screen.getByRole("button", { name: /^delete$/i }));
    expect(screen.getByText(/delete this note/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Confirm deletion
    await user.click(screen.getByRole("button", { name: /^delete$/i }));
    await user.click(screen.getByRole("button", { name: /confirm delete/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-1",
        expect.objectContaining({
          method: "DELETE",
          credentials: "same-origin",
        }),
      );
    });
    expect(screen.queryByRole("button", { name: /temporary note/i })).not.toBeInTheDocument();
  });

  it("enforces visibility permissions in the UI and allows owner to change visibility", async () => {
    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-owned",
                owner_id: "m-2",
                owner_username: "bob",
                title: "My Note",
                body: "Owned by me",
                visibility: "private",
                tags: [],
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
              {
                id: "note-view",
                owner_id: "m-1",
                owner_username: "alice",
                title: "Alice View Note",
                body: "Read only for bob",
                visibility: "household_view",
                tags: ["info"],
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
              {
                id: "note-edit",
                owner_id: "m-1",
                owner_username: "alice",
                title: "Alice Edit Note",
                body: "Collaborative",
                visibility: "household_edit",
                tags: [],
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // PATCH /api/notes/note-owned/visibility
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-owned",
              owner_id: "m-2",
              owner_username: "bob",
              title: "My Note",
              body: "Owned by me",
              visibility: "household_view",
              tags: [],
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:05:00Z",
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-2" currentMemberRole="member" />);

    expect(await screen.findByDisplayValue("My Note")).toBeInTheDocument();

    // Owner can change visibility via selector (editor header)
    const visSelect = screen.getByLabelText("Visibility");
    await user.selectOptions(visSelect, "household_view");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-owned/visibility",
        expect.objectContaining({
          method: "PATCH",
          credentials: "same-origin",
        }),
      );
    });

    // Switch to Alice's household_view note -> Read-only, no Save or Delete
    await user.click(screen.getByRole("button", { name: /alice view note/i }));
    expect(screen.getByText(/read-only/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^save$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^delete$/i })).not.toBeInTheDocument();

    // Switch to Alice's household_edit note -> Save is available, Delete & visibility selector are not
    await user.click(screen.getByRole("button", { name: /alice edit note/i }));
    expect(screen.getByRole("button", { name: /^save$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^delete$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Visibility")).not.toBeInTheDocument();
  });

  it("supports adding/removing tags, filtering by tag, and full-text search", async () => {
    const fetchMock = vi
      .fn()
      // Initial GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                owner_username: "alice",
                title: "Groceries",
                body: "Milk",
                visibility: "household_edit",
                tags: ["food", "weekly"],
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // PUT /api/notes/note-1 after tag edits
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-1",
              owner_id: "m-1",
              owner_username: "alice",
              title: "Groceries",
              body: "Milk",
              visibility: "household_edit",
              tags: ["weekly", "errands"],
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:05:00Z",
            },
          }),
          { status: 200 },
        ),
      )
      // GET /api/notes?tag=weekly
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                owner_username: "alice",
                title: "Groceries",
                body: "Milk",
                visibility: "household_edit",
                tags: ["weekly", "errands"],
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:05:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notes?q=milk&tag=weekly
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-1" currentMemberRole="admin" />);

    expect(await screen.findByDisplayValue("Groceries")).toBeInTheDocument();

    // Remove "food" tag and add "errands" tag, then save
    await user.click(screen.getByRole("button", { name: /remove tag food/i }));
    const tagInput = screen.getByLabelText(/add tag/i);
    await user.type(tagInput, "errands{enter}");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-1",
        expect.objectContaining({
          method: "PUT",
          body: expect.stringContaining('"tags":["weekly","errands"]'),
        }),
      );
    });

    // Filter by tag "weekly"
    await user.click(screen.getByRole("button", { name: /filter by tag weekly/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes?tag=weekly",
        expect.objectContaining({ credentials: "same-origin" }),
      );
    });

    // Search notes
    const searchInput = screen.getByLabelText(/search notes/i);
    await user.type(searchInput, "milk");
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes?q=milk&tag=weekly",
        expect.objectContaining({ credentials: "same-origin" }),
      );
    });
  });

  it("renders Private and Household Spaces, collapsible nested Notebooks, and Pinned Notes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-pin",
                owner_id: "m-1",
                title: "Daily Focus",
                body: "Top priority",
                kind: "document",
                space: "private",
                is_pinned: true,
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
              {
                id: "note-nested",
                owner_id: "m-1",
                title: "Q1 Goals",
                body: "Ship workspace",
                kind: "database",
                space: "private",
                parent_notebook_id: "nb-2",
                is_pinned: false,
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
              {
                id: "note-house",
                owner_id: "m-1",
                title: "Meal Plan",
                body: "Tacos",
                kind: "canvas",
                space: "household",
                parent_notebook_id: "nb-3",
                is_pinned: false,
                visibility: "household_edit",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebooks: [
              { id: "nb-1", owner_id: "m-1", space: "private", name: "Journal", sort_order: 0 },
              { id: "nb-2", owner_id: "m-1", space: "private", parent_id: "nb-1", name: "2026", sort_order: 0 },
              { id: "nb-3", owner_id: "m-1", space: "household", name: "Kitchen", sort_order: 0 },
            ],
          }),
          { status: 200 },
        ),
      )
      // PATCH /api/notes/note-nested (pin)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-nested",
              owner_id: "m-1",
              title: "Q1 Goals",
              body: "Ship workspace",
              kind: "database",
              space: "private",
              parent_notebook_id: "nb-2",
              is_pinned: true,
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:05:00Z",
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);

    expect(await screen.findByText("Private Space", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Household Space", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Pinned", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Journal", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("2026", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Kitchen", { selector: "span" })).toBeInTheDocument();
    expect(screen.getAllByText("Q1 Goals").length).toBeGreaterThan(0);

    // Collapse Journal -> hides nested 2026 notebook and Q1 Goals
    await user.click(screen.getByRole("button", { name: /collapse notebook journal/i }));
    expect(screen.queryByText("2026", { selector: "span" })).not.toBeInTheDocument();

    // Expand Journal again -> shows 2026 and Q1 Goals
    await user.click(screen.getByRole("button", { name: /expand notebook journal/i }));
    expect(screen.getByText("2026", { selector: "span" })).toBeInTheDocument();

    // Select Q1 Goals and pin it
    await user.click(screen.getByRole("button", { name: /q1 goals/i }));
    await user.click(screen.getByRole("button", { name: /pin note/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-nested",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ is_pinned: true }),
        }),
      );
    });
  });

  it("supports creating, renaming, nesting, and deleting Notebooks in the sidebar", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ notes: [] }), { status: 200 }))
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // POST /api/notebooks (Private -> Projects)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebook: { id: "nb-1", owner_id: "m-1", space: "private", name: "Projects", sort_order: 0 },
          }),
          { status: 201 },
        ),
      )
      // PATCH /api/notebooks/nb-1 (rename to Work)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebook: { id: "nb-1", owner_id: "m-1", space: "private", name: "Work", sort_order: 0 },
          }),
          { status: 200 },
        ),
      )
      // POST /api/notebooks (nested under Work -> Q2)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebook: { id: "nb-2", owner_id: "m-1", space: "private", parent_id: "nb-1", name: "Q2", sort_order: 0 },
          }),
          { status: 201 },
        ),
      )
      // DELETE /api/notebooks/nb-1
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);

    expect(await screen.findByText("Private Space", { selector: "span" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /new private notebook/i }));
    const nbInput = screen.getByLabelText(/notebook name/i);
    await user.type(nbInput, "Projects{enter}");

    expect(await screen.findByText("Projects", { selector: "span" })).toBeInTheDocument();

    // Rename Projects -> Work
    await user.click(screen.getByRole("button", { name: /rename notebook projects/i }));
    const renameInput = screen.getByLabelText("Rename notebook");
    await user.clear(renameInput);
    await user.type(renameInput, "Work{enter}");

    expect(await screen.findByText("Work", { selector: "span" })).toBeInTheDocument();

    // Nest a child notebook Q2 under Work
    await user.click(screen.getByRole("button", { name: /new notebook in work/i }));
    await user.type(screen.getByLabelText(/notebook name/i), "Q2{enter}");
    expect(await screen.findByText("Q2", { selector: "span" })).toBeInTheDocument();

    // Delete Work
    await user.click(screen.getByRole("button", { name: /delete notebook work/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notebooks/nb-1",
        expect.objectContaining({ method: "DELETE" }),
      );
    });
    expect(screen.queryByText("Work")).not.toBeInTheDocument();
  });

  it("creates a unified Note with kind, Space, and Notebook", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ notes: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebooks: [{ id: "nb-3", owner_id: "m-1", space: "household", name: "Kitchen", sort_order: 0 }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-db",
              owner_id: "m-1",
              title: "Pantry Inventory",
              body: "",
              kind: "database",
              space: "household",
              parent_notebook_id: "nb-3",
              visibility: "household_edit",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:00:00Z",
            },
          }),
          { status: 201 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);

    expect(await screen.findByText("Kitchen")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/note kind/i), "database");
    await user.selectOptions(screen.getByLabelText(/note space/i), "household");
    await user.selectOptions(screen.getByLabelText(/note notebook/i), "nb-3");

    const titleInput = screen.getByLabelText(/note title/i);
    await user.type(titleInput, "Pantry Inventory");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"kind":"database"'),
        }),
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes",
        expect.objectContaining({
          body: expect.stringContaining('"parent_notebook_id":"nb-3"'),
        }),
      );
    });
  });

  it("debounces REST auto-save with save-state feedback for rich block Document Notes", async () => {
    const richBody = [
      "> [!INFO]",
      "> Initial callout",
      "",
      "$$",
      "a^2 + b^2 = c^2",
      "$$",
    ].join("\n");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-rich",
                owner_id: "m-1",
                title: "Architecture Spec",
                body: richBody,
                kind: "document",
                space: "private",
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(emptyNotebooksResponse())
      .mockResolvedValueOnce(emptyBacklinksResponse())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-rich",
              owner_id: "m-1",
              title: "Architecture Spec v2",
              body: richBody,
              kind: "document",
              space: "private",
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:01:00Z",
            },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);

    expect(await screen.findByRole("note", { name: /info callout/i })).toBeInTheDocument();

    const titleInput = screen.getByLabelText(/note title/i);
    await user.type(titleInput, " v2");

    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();

    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/notes/note-rich",
          expect.objectContaining({
            method: "PUT",
            body: expect.stringContaining('"title":"Architecture Spec v2"'),
          }),
        );
      },
      { timeout: 2500 },
    );

    expect(await screen.findByText(/all changes saved/i)).toBeInTheDocument();
  });
});
