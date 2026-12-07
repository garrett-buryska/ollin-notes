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

describe("Version History, Templates & Trash Recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the Version History drawer and restores a selected snapshot", async () => {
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
                title: "Current Draft",
                body: "Latest body content",
                kind: "document",
                space: "private",
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:10:00Z",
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
      // GET /api/notes/note-1/versions
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            versions: [
              {
                id: "ver-2",
                note_id: "note-1",
                title: "Second Draft",
                body: "Second body",
                kind: "document",
                tags: [],
                edited_by: "m-1",
                edited_by_username: "alice",
                created_at: "2026-12-05T12:05:00Z",
              },
              {
                id: "ver-1",
                note_id: "note-1",
                title: "First Draft",
                body: "First body",
                kind: "document",
                tags: ["initial"],
                edited_by: "m-1",
                edited_by_username: "alice",
                created_at: "2026-12-05T12:01:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // POST /api/notes/note-1/versions/ver-1/restore
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-1",
              owner_id: "m-1",
              title: "First Draft",
              body: "First body",
              kind: "document",
              space: "private",
              tags: ["initial"],
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:15:00Z",
            },
          }),
          { status: 200 },
        ),
      )
      // GET /api/notes/note-1/backlinks (after restore updates active note)
      .mockResolvedValueOnce(emptyBacklinksResponse());

    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByText("Current Draft")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /version history/i }));

    expect(await screen.findByRole("dialog", { name: /version history/i })).toBeInTheDocument();
    expect(await screen.findByText("First Draft")).toBeInTheDocument();
    expect(screen.getByText("Second Draft")).toBeInTheDocument();

    const restoreButtons = screen.getAllByRole("button", { name: /restore/i });
    await user.click(restoreButtons[1]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-1/versions/ver-1/restore",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/note title/i)).toHaveValue("First Draft");
    });
  });

  it("saves a note as a template and instantiates a new note from the Template gallery into a notebook", async () => {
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
                title: "Meeting Agenda",
                body: "## Topics\n\n- ",
                kind: "document",
                space: "private",
                is_template: false,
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
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebooks: [
              {
                id: "nb-1",
                owner_id: "m-1",
                space: "private",
                name: "Work",
                sort_order: 0,
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // PATCH /api/notes/note-1 (save as template)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-1",
              owner_id: "m-1",
              title: "Meeting Agenda",
              body: "## Topics\n\n- ",
              kind: "document",
              space: "private",
              is_template: true,
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:02:00Z",
            },
          }),
          { status: 200 },
        ),
      )
      // GET /api/notes?is_template=true
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-1",
                owner_id: "m-1",
                title: "Meeting Agenda",
                body: "## Topics\n\n- ",
                kind: "document",
                space: "private",
                is_template: true,
                visibility: "private",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:02:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // POST /api/templates/note-1/instantiate
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-2",
              owner_id: "m-1",
              title: "Monday Sync",
              body: "## Topics\n\n- ",
              kind: "document",
              space: "private",
              parent_notebook_id: "nb-1",
              is_template: false,
              visibility: "private",
              created_at: "2026-12-05T12:05:00Z",
              updated_at: "2026-12-05T12:05:00Z",
            },
          }),
          { status: 201 },
        ),
      )
      // GET /api/notes/note-2/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse());

    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByText("Meeting Agenda")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /mark as template/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/notes/note-1",
        expect.objectContaining({ method: "PATCH" }),
      );
    });

    await user.click(screen.getByRole("button", { name: /templates/i }));
    expect(await screen.findByRole("dialog", { name: /template gallery/i })).toBeInTheDocument();

    const notebookSelect = screen.getByLabelText(/target notebook/i);
    await user.selectOptions(notebookSelect, "nb-1");

    const titleInput = screen.getByLabelText(/new note title/i);
    await user.clear(titleInput);
    await user.type(titleInput, "Monday Sync");

    await user.click(screen.getByRole("button", { name: /use template/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/templates/note-1/instantiate",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/note title/i)).toHaveValue("Monday Sync");
    });
  });

  it("opens Trash, restores a soft-deleted note, and permanently purges a trashed notebook", async () => {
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
                title: "Active Note",
                body: "Still here",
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
      // GET /api/notebooks
      .mockResolvedValueOnce(emptyNotebooksResponse())
      // GET /api/notes/note-1/backlinks
      .mockResolvedValueOnce(emptyBacklinksResponse())
      // GET /api/trash
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-2",
                owner_id: "m-1",
                title: "Deleted Note",
                body: "Recover me",
                kind: "document",
                space: "private",
                visibility: "private",
                deleted_at: "2026-12-05T12:10:00Z",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:10:00Z",
              },
            ],
            notebooks: [
              {
                id: "nb-2",
                owner_id: "m-1",
                space: "private",
                name: "Deleted Notebook",
                sort_order: 0,
                deleted_at: "2026-12-05T12:11:00Z",
                created_at: "2026-12-05T12:00:00Z",
                updated_at: "2026-12-05T12:11:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // POST /api/trash/notes/note-2/restore
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            note: {
              id: "note-2",
              owner_id: "m-1",
              title: "Deleted Note",
              body: "Recover me",
              kind: "document",
              space: "private",
              visibility: "private",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:12:00Z",
            },
          }),
          { status: 200 },
        ),
      )
      // DELETE /api/trash/notebooks/nb-2
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<NotesView />);

    expect(await screen.findByText("Active Note")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^trash$/i }));
    expect(await screen.findByRole("dialog", { name: /trash/i })).toBeInTheDocument();

    expect(await screen.findByText("Deleted Note")).toBeInTheDocument();
    expect(screen.getByText("Deleted Notebook")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /restore note deleted note/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/trash/notes/note-2/restore",
        expect.objectContaining({ method: "POST", credentials: "same-origin" }),
      );
    });

    await user.click(screen.getByRole("button", { name: /purge notebook deleted notebook/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/trash/notebooks/nb-2",
        expect.objectContaining({ method: "DELETE", credentials: "same-origin" }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByText("Deleted Notebook")).not.toBeInTheDocument();
    });
  });
});
