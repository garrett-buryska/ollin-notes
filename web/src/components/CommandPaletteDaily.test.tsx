import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";

const SAMPLE_NOTEBOOKS = [
  {
    id: "nb-1",
    owner_id: "m1",
    space: "private",
    name: "Research",
    sort_order: 0,
  },
];

const SAMPLE_NOTES = [
  {
    id: "note-1",
    owner_id: "m1",
    title: "Field Journal",
    body: "# Morning Walk\n\nSaw **herons** by the river.",
    kind: "document",
    space: "private",
    parent_notebook_id: "nb-1",
    visibility: "private",
    tags: ["nature/birds"],
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
  },
  {
    id: "note-2",
    owner_id: "m1",
    title: "Sourdough Starter",
    body: "# Baking\n\nFeed with rye flour.",
    kind: "document",
    space: "household",
    visibility: "household_edit",
    tags: ["kitchen/baking"],
    created_at: "2026-12-05T11:00:00Z",
    updated_at: "2026-12-05T11:00:00Z",
  },
];

function todayYMD(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

describe("Command Palette (Cmd+K) & Daily Notes (Cmd+D)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-workspace-layout");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setupMockServer() {
    const today = todayYMD();
    let dailyCalls = 0;
    const searchCalls: string[] = [];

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
    };

    const dailyNotebook = {
      id: "nb-daily",
      owner_id: "m1",
      space: "private",
      name: "Daily Notes",
      sort_order: 0,
    };

    const dailyNote = {
      id: "note-daily-today",
      owner_id: "m1",
      title: today,
      body: `# ${today}\n\n`,
      kind: "document",
      space: "private",
      parent_notebook_id: "nb-daily",
      visibility: "private",
      tags: ["daily"],
      created_at: "2026-12-06T08:00:00Z",
      updated_at: "2026-12-06T08:00:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/me") {
        return new Response(JSON.stringify({ member: { id: "m1", username: "alice", role: "admin" } }), {
          status: 200,
        });
      }
      if (url === "/api/members") {
        return new Response(JSON.stringify({ members: [{ id: "m1", username: "alice", role: "admin" }] }), {
          status: 200,
        });
      }
      if (url === "/api/appearance") {
        if (method === "PUT" || method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}"));
          Object.assign(serverAppearance, body);
        }
        return new Response(JSON.stringify({ appearance: serverAppearance }), { status: 200 });
      }
      if (url === "/api/notebooks") {
        return new Response(JSON.stringify({ notebooks: SAMPLE_NOTEBOOKS }), { status: 200 });
      }
      if (url.startsWith("/api/notes/search")) {
        searchCalls.push(url);
        const parsed = new URL(url, "http://localhost");
        const q = (parsed.searchParams.get("q") ?? "").toLowerCase();
        const filtered = SAMPLE_NOTES.filter(
          (n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q),
        );
        return new Response(JSON.stringify({ notes: filtered }), { status: 200 });
      }
      if (url === "/api/notes/daily" && method === "POST") {
        dailyCalls += 1;
        const created = dailyCalls === 1;
        return new Response(
          JSON.stringify({ note: dailyNote, notebook: dailyNotebook, created }),
          { status: created ? 201 : 200 },
        );
      }
      if (url.startsWith("/api/notes/") && url.endsWith("/backlinks")) {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      if (url === "/api/notes") {
        return new Response(JSON.stringify({ notes: SAMPLE_NOTES }), { status: 200 });
      }
      if (url === "/api/graph") {
        return new Response(JSON.stringify({ nodes: [], edges: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, searchCalls, getDailyCalls: () => dailyCalls, today };
  }

  it("opens Command Palette with Cmd+K, searches via /api/notes/search, and opens selected note with keyboard", async () => {
    const user = userEvent.setup();
    const { searchCalls } = setupMockServer();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("Field Journal")).toBeInTheDocument();
    });

    // Open Command Palette with Cmd+K.
    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const paletteInput = await screen.findByRole("combobox", { name: /command palette/i });
    expect(paletteInput).toBeInTheDocument();

    // Type "rye" -> queries /api/notes/search?q=rye and shows Sourdough Starter.
    await user.type(paletteInput, "rye");

    await waitFor(() => {
      expect(searchCalls.some((u) => u.includes("/api/notes/search") && u.includes("q=rye"))).toBe(true);
    });

    // Navigate with ArrowDown / Enter to open Sourdough Starter.
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Sourdough Starter/i })).toBeInTheDocument();
    });
    fireEvent.keyDown(paletteInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByDisplayValue("Sourdough Starter")).toBeInTheDocument();
    });
    expect(screen.queryByRole("combobox", { name: /command palette/i })).not.toBeInTheDocument();
  });

  it("executes workspace commands from Command Palette (switch theme, switch layout, open Graph View)", async () => {
    const user = userEvent.setup();
    setupMockServer();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("Field Journal")).toBeInTheDocument();
    });

    // Switch theme via Command Palette.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const paletteInput = await screen.findByRole("combobox", { name: /command palette/i });
    await user.type(paletteInput, "Nocturne Studio");
    const themeOption = await screen.findByRole("option", { name: /Nocturne Studio/i });
    await user.click(themeOption);

    await waitFor(() => {
      expect(document.documentElement.getAttribute("data-theme")).toBe("nocturne-studio");
    });

    // Switch layout via Command Palette.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const layoutInput = await screen.findByRole("combobox", { name: /command palette/i });
    await user.type(layoutInput, "Focus / Zen");
    const layoutOption = await screen.findByRole("option", { name: /Focus \/ Zen/i });
    await user.click(layoutOption);

    await waitFor(() => {
      expect(document.documentElement.getAttribute("data-workspace-layout")).toBe("focus-zen");
    });

    // Open Graph View via Command Palette.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const graphInput = await screen.findByRole("combobox", { name: /command palette/i });
    await user.type(graphInput, "Graph View");
    const graphOption = await screen.findByRole("option", { name: /Graph View/i });
    await user.click(graphOption);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Graph$/i })).toHaveAttribute("aria-pressed", "true");
    });
  });

  it("opens today's Daily Note idempotently via Cmd+D and Daily Note button", async () => {
    const user = userEvent.setup();
    const { getDailyCalls, today } = setupMockServer();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByDisplayValue("Field Journal")).toBeInTheDocument();
    });

    // Trigger via Cmd+D.
    fireEvent.keyDown(window, { key: "d", metaKey: true });

    await waitFor(() => {
      expect(getDailyCalls()).toBe(1);
      expect(screen.getByDisplayValue(today)).toBeInTheDocument();
    });

    // Trigger again via Daily Note button: should be idempotent (no duplicate notebook/note).
    const dailyBtn = screen.getByRole("button", { name: /^Daily Note$/i });
    await user.click(dailyBtn);

    await waitFor(() => {
      expect(getDailyCalls()).toBe(2);
    });
    expect(screen.getAllByRole("option", { name: "Daily Notes" }).length).toBe(1);
  });
});
