import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

describe("Markdown / Obsidian .zip Import & .md / .html / Print-PDF Export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("imports a .md or .zip file via /api/import and adds imported notes & notebooks", async () => {
    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(new Response(JSON.stringify({ notes: [] }), { status: 200 }))
      // GET /api/notebooks
      .mockResolvedValueOnce(new Response(JSON.stringify({ notebooks: [] }), { status: 200 }))
      // POST /api/import
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-imp-1",
                owner_id: "m-1",
                title: "Vault Overview",
                body: "Imported body with [[Second Note]]",
                kind: "document",
                space: "private",
                parent_notebook_id: "nb-imp-1",
                visibility: "private",
                tags: ["vault/imported"],
                created_at: "2026-12-06T12:00:00Z",
                updated_at: "2026-12-06T12:00:00Z",
              },
            ],
            notebooks: [
              {
                id: "nb-imp-1",
                owner_id: "m-1",
                owner_username: "alice",
                space: "private",
                name: "Vault Folder",
                sort_order: 0,
                created_at: "2026-12-06T12:00:00Z",
                updated_at: "2026-12-06T12:00:00Z",
              },
            ],
            attachments_count: 1,
          }),
          { status: 201 },
        ),
      )
      // GET /api/notes/note-imp-1/backlinks
      .mockResolvedValueOnce(new Response(JSON.stringify({ backlinks: [] }), { status: 200 }));

    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);
    const user = userEvent.setup();

    const importBtn = await screen.findByRole("button", { name: "Import" });
    await user.click(importBtn);
    const fileInput = screen.getByLabelText(/Select/i);
    const zipFile = new File(["PK\x03\x04"], "obsidian-vault.zip", {
      type: "application/zip",
    });
    await user.upload(fileInput, zipFile);

    const dialog = screen.getByRole("dialog", { name: "Import Notes" });
    await user.click(dialog.querySelector('button[type="submit"]')!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/import",
        expect.objectContaining({
          method: "POST",
          body: expect.any(FormData),
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue("Vault Overview")).toBeInTheDocument();
      expect(screen.getAllByText("Vault Folder").length).toBeGreaterThan(0);
    });
  });

  it("exports an active Note as .md, .zip, .html and triggers Print / PDF", async () => {
    const createObjectURLSpy = vi.fn(() => "blob:mock-url");
    const revokeObjectURLSpy = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notes: [
              {
                id: "note-exp-1",
                owner_id: "m-1",
                title: "Field Notes",
                body: "# Field Notes\nContent here",
                kind: "document",
                space: "private",
                visibility: "private",
                tags: ["field"],
                created_at: "2026-12-06T12:00:00Z",
                updated_at: "2026-12-06T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks
      .mockResolvedValueOnce(new Response(JSON.stringify({ notebooks: [] }), { status: 200 }))
      // GET /api/notes/note-exp-1/backlinks
      .mockResolvedValueOnce(new Response(JSON.stringify({ backlinks: [] }), { status: 200 }))
      // GET /api/notes/note-exp-1/export?format=md
      .mockResolvedValueOnce(
        new Response("---\ntitle: \"Field Notes\"\n---\n", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="Field Notes.md"' },
        }),
      )
      // GET /api/notes/note-exp-1/export?format=zip
      .mockResolvedValueOnce(
        new Response("PK\x03\x04", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="Field Notes.zip"' },
        }),
      )
      // GET /api/notes/note-exp-1/export?format=html
      .mockResolvedValueOnce(
        new Response("<!DOCTYPE html><html></html>", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="Field Notes.html"' },
        }),
      );

    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Field Notes")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Export note" }));
    await user.click(screen.getByRole("button", { name: "Export .md" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/notes/note-exp-1/export?format=md");
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole("button", { name: "Export note" }));
    await user.click(screen.getByRole("button", { name: "Export .zip" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/notes/note-exp-1/export?format=zip");
      expect(clickSpy).toHaveBeenCalledTimes(2);
    });

    await user.click(screen.getByRole("button", { name: "Export note" }));
    await user.click(screen.getByRole("button", { name: "Export .html" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/notes/note-exp-1/export?format=html");
      expect(clickSpy).toHaveBeenCalledTimes(3);
    });

    await user.click(screen.getByRole("button", { name: "Export note" }));
    await user.click(screen.getByRole("button", { name: "Print / PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("exports a Notebook as .zip from the sidebar", async () => {
    const createObjectURLSpy = vi.fn(() => "blob:mock-nb-url");
    const revokeObjectURLSpy = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const fetchMock = vi
      .fn()
      // GET /api/notes
      .mockResolvedValueOnce(new Response(JSON.stringify({ notes: [] }), { status: 200 }))
      // GET /api/notebooks
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            notebooks: [
              {
                id: "nb-1",
                owner_id: "m-1",
                owner_username: "alice",
                space: "private",
                name: "Research",
                sort_order: 0,
                created_at: "2026-12-06T12:00:00Z",
                updated_at: "2026-12-06T12:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // GET /api/notebooks/nb-1/export?format=zip
      .mockResolvedValueOnce(
        new Response("PK\x03\x04", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="Research.zip"' },
        }),
      )
      // GET /api/notebooks/nb-1/export?format=html
      .mockResolvedValueOnce(
        new Response("<!DOCTYPE html><html></html>", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="Research.html"' },
        }),
      );

    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="m-1" currentMemberRole="member" />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export notebook Research" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Export notebook Research" }));
    await user.click(screen.getByRole("button", { name: "Export .zip" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/notebooks/nb-1/export?format=zip");
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole("button", { name: "Export notebook Research" }));
    await user.click(screen.getByRole("button", { name: "Export .html" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/notebooks/nb-1/export?format=html");
      expect(clickSpy).toHaveBeenCalledTimes(2);
    });
  });
});
