import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { APPEARANCE_STORAGE_KEY } from "../lib/appearance";

const SAMPLE_NOTES = [
  {
    id: "note-1",
    owner_id: "m1",
    title: "Field Journal",
    body: "# Morning Walk\n\nSaw **herons** by the river.",
    kind: "document",
    space: "private",
    visibility: "private",
    tags: ["nature"],
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
  },
  {
    id: "note-2",
    owner_id: "m1",
    title: "Kitchen Inventory",
    body: "# Pantry\n\n- Olive oil\n- Sea salt",
    kind: "document",
    space: "household",
    visibility: "household_edit",
    tags: ["home"],
    created_at: "2026-12-05T11:00:00Z",
    updated_at: "2026-12-05T11:00:00Z",
  },
];

describe("Switchable Workspace Layouts & Mobile Shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-workspace-layout");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockServer(initialAppearance?: Record<string, unknown>) {
    const serverAppearance = {
      member_id: "m1",
      theme_id: "vellum-paper",
      custom_tokens: {},
      paper_texture: "blank",
      corner_radius: "soft",
      font_pairing: "literary",
      font_size_px: 16,
      line_height: 1.65,
      page_width: "standard",
      workspace_layout: "atelier-3pane",
      layout_state: {
        open_tabs: [],
        active_tab: "",
        split_note_id: "",
        sidebar_collapsed: false,
        inspector_open: true,
      },
      ...initialAppearance,
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (url === "/api/me") {
        return new Response(
          JSON.stringify({ member: { id: "m1", username: "alice", role: "member" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/members") {
        return new Response(
          JSON.stringify({ members: [{ id: "m1", username: "alice", role: "member" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/appearance" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ appearance: serverAppearance }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/appearance" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        Object.assign(serverAppearance, body);
        return new Response(JSON.stringify({ appearance: serverAppearance }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/notes")) {
        return new Response(JSON.stringify({ notes: SAMPLE_NOTES }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/notebooks")) {
        return new Response(JSON.stringify({ notebooks: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    return { fetchSpy, serverAppearance };
  }

  it("switches between all 4 workspace layouts via UI buttons and Alt+1..4 shortcuts", async () => {
    mockServer();
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByLabelText("Note inspector")).toBeInTheDocument();
    expect(document.documentElement.dataset.workspaceLayout).toBe("atelier-3pane");

    // Switch to Focus / Zen via UI button
    await user.click(screen.getByRole("button", { name: /^Focus$/i }));
    await waitFor(() => {
      expect(document.documentElement.dataset.workspaceLayout).toBe("focus-zen");
    });
    expect(screen.queryByLabelText("Note inspector")).not.toBeInTheDocument();

    // Switch to Split & Multi-Tab via UI button
    await user.click(screen.getByRole("button", { name: /^Split Tabs$/i }));
    await waitFor(() => {
      expect(document.documentElement.dataset.workspaceLayout).toBe("split-tabs");
    });
    expect(screen.getByRole("tablist", { name: "Open note tabs" })).toBeInTheDocument();

    // Switch to Card / Gallery via Alt+4 keyboard shortcut
    fireEvent.keyDown(window, { key: "4", altKey: true });
    await waitFor(() => {
      expect(document.documentElement.dataset.workspaceLayout).toBe("card-gallery");
    });
    expect(screen.getByLabelText("Note gallery")).toBeInTheDocument();

    // Click a card to open its editor, then return to gallery
    await user.click(screen.getByRole("button", { name: /Kitchen Inventory/i }));
    expect(screen.getByLabelText("Note title")).toHaveValue("Kitchen Inventory");
    await user.click(screen.getByRole("button", { name: /Back to Gallery/i }));
    expect(screen.getByLabelText("Note gallery")).toBeInTheDocument();

    // Switch back to Atelier 3-Pane via Alt+1
    fireEvent.keyDown(window, { key: "1", altKey: true });
    await waitFor(() => {
      expect(document.documentElement.dataset.workspaceLayout).toBe("atelier-3pane");
    });
    expect(screen.getByLabelText("Note inspector")).toBeInTheDocument();
  });

  it("opens multiple tabs, toggles side-by-side split pane, closes tabs, and persists across reloads", async () => {
    const { fetchSpy, serverAppearance } = mockServer();
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    expect(await screen.findByText("Field Journal")).toBeInTheDocument();

    // Switch to Split & Multi-Tab
    await user.click(screen.getByRole("button", { name: /^Split Tabs$/i }));
    expect(await screen.findByRole("tab", { name: "Field Journal" })).toBeInTheDocument();

    // Open second note in a tab from sidebar
    await user.click(screen.getByRole("button", { name: /Kitchen Inventory/i }));
    expect(await screen.findByRole("tab", { name: "Kitchen Inventory" })).toBeInTheDocument();

    // Open Field Journal in the side-by-side split pane
    await user.click(screen.getByRole("button", { name: "Split view with Field Journal" }));
    expect(await screen.findByLabelText("Split pane")).toBeInTheDocument();
    expect(screen.getByLabelText("Split note title")).toHaveValue("Field Journal");

    // Verify persistence to /api/appearance and localStorage
    await waitFor(() => {
      expect(serverAppearance.workspace_layout).toBe("split-tabs");
      expect(serverAppearance.layout_state.open_tabs).toEqual(["note-1", "note-2"]);
      expect(serverAppearance.layout_state.active_tab).toBe("note-2");
      expect(serverAppearance.layout_state.split_note_id).toBe("note-1");
    });

    const stored = JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}") as {
      workspace_layout?: string;
      layout_state?: { open_tabs?: string[]; active_tab?: string; split_note_id?: string };
    };
    expect(stored.workspace_layout).toBe("split-tabs");
    expect(stored.layout_state?.open_tabs).toEqual(["note-1", "note-2"]);
    expect(stored.layout_state?.split_note_id).toBe("note-1");

    // Unmount and remount App to simulate full page reload
    unmount();
    expect(fetchSpy).toHaveBeenCalled();

    render(<App />);
    expect(await screen.findByRole("tab", { name: "Field Journal" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Kitchen Inventory" })).toBeInTheDocument();
    expect(screen.getByLabelText("Split pane")).toBeInTheDocument();
    expect(screen.getByLabelText("Note title")).toHaveValue("Kitchen Inventory");

    // Close split pane and close a tab
    await user.click(screen.getByRole("button", { name: "Close split pane" }));
    expect(screen.queryByLabelText("Split pane")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close tab Field Journal" }));
    expect(screen.queryByRole("tab", { name: "Field Journal" })).not.toBeInTheDocument();
  });

  it("opens and auto-closes the mobile slide-over Spaces/Notebooks drawer and cycles layouts from quick actions", async () => {
    mockServer();
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Field Journal")).toBeInTheDocument();

    // Open mobile slide-over drawer
    await user.click(screen.getByRole("button", { name: "Open spaces drawer" }));
    const dialog = screen.getByRole("dialog", { name: "Spaces and Notebooks" });
    expect(dialog).toBeInTheDocument();

    // Selecting a note inside the drawer switches the note and closes the drawer
    const drawerNotes = screen.getAllByRole("button", { name: /Kitchen Inventory/i });
    await user.click(drawerNotes[drawerNotes.length - 1]);
    expect(screen.queryByRole("dialog", { name: "Spaces and Notebooks" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Note title")).toHaveValue("Kitchen Inventory");

    // Mobile bottom quick actions: cycle layout
    expect(screen.getByLabelText("Mobile quick actions")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cycle layout" }));
    await waitFor(() => {
      expect(document.documentElement.dataset.workspaceLayout).toBe("focus-zen");
    });
  });
});
