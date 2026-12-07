import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotesView } from "./NotesView";

// jsdom Excalidraw shim: renders a controllable surface that exposes theme, initialData, and triggers onChange.
vi.mock("@excalidraw/excalidraw", () => {
  return {
    Excalidraw: ({
      theme,
      initialData,
      onChange,
      viewModeEnabled,
    }: {
      theme?: "light" | "dark";
      initialData?: { elements?: unknown[]; appState?: Record<string, unknown>; files?: Record<string, unknown> };
      onChange?: (elements: unknown[], appState: Record<string, unknown>, files: Record<string, unknown>) => void;
      viewModeEnabled?: boolean;
    }) => {
      return (
        <div
          data-testid="excalidraw-mock"
          data-theme={theme ?? "light"}
          data-readonly={String(Boolean(viewModeEnabled))}
          data-element-count={String(initialData?.elements?.length ?? 0)}
          data-bg={String(initialData?.appState?.viewBackgroundColor ?? "")}
        >
          <span>Excalidraw ({theme})</span>
          <button
            type="button"
            onClick={() =>
              onChange?.(
                [
                  ...(initialData?.elements ?? []),
                  { id: "stroke-1", type: "freedraw", x: 10, y: 20, width: 100, height: 40 },
                ],
                { viewBackgroundColor: initialData?.appState?.viewBackgroundColor ?? "#faf7f0" },
                initialData?.files ?? {},
              )
            }
          >
            Simulate Draw
          </button>
        </div>
      );
    },
  };
});

describe("Spatial Canvas Whiteboard (via NotesView)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("renders a canvas Note with Excalidraw synced to active Appearance Profile and auto-saves scene JSON via REST", async () => {
    const initialScene = JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "ollin-notes",
      elements: [{ id: "existing-1", type: "rectangle", x: 0, y: 0, width: 80, height: 40 }],
      appState: { viewBackgroundColor: "#16181d" },
      files: {},
    });

    const canvasNote = {
      id: "canvas-1",
      owner_id: "u1",
      owner_username: "alice",
      title: "Mind Map",
      body: initialScene,
      kind: "canvas",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T00:00:00Z",
      updated_at: "2026-12-06T00:00:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/notes" && method === "GET") {
        return new Response(JSON.stringify({ notes: [canvasNote] }), { status: 200 });
      }
      if (url === "/api/notebooks" && method === "GET") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url === "/api/tags" && method === "GET") {
        return new Response(JSON.stringify({ tags: [] }), { status: 200 });
      }
      if (url.includes("/backlinks") && method === "GET") {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      if (url === "/api/notes/canvas-1" && method === "PUT") {
        const sent = JSON.parse(String(init?.body ?? "{}")) as { body?: string; kind?: string };
        return new Response(
          JSON.stringify({
            note: {
              ...canvasNote,
              body: sent.body ?? canvasNote.body,
              kind: sent.kind ?? "canvas",
              updated_at: "2026-12-06T00:01:00Z",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);

    render(
      <NotesView
        currentMemberId="u1"
        appearance={{
          theme_id: "nocturne-studio",
          font_pairing: "literary",
          paper_texture: "blank",
          corner_radius: "soft",
          font_size_px: 16,
          line_height: 1.65,
          page_width: "standard",
          workspace_layout: "atelier-3pane",
          custom_tokens: {},
          layout_state: {},
        }}
      />,
    );

    // Wait for canvas note to load and Excalidraw to render in dark mode
    const excalidraw = await screen.findByTestId("excalidraw-mock");
    expect(excalidraw).toHaveAttribute("data-theme", "dark");
    expect(excalidraw).toHaveAttribute("data-element-count", "1");

    // Trigger a drawing change -> should debounce auto-save via PUT /api/notes/canvas-1
    await userEvent.click(screen.getByRole("button", { name: /simulate draw/i }));

    await waitFor(
      () => {
        const putCall = fetchMock.mock.calls.find(
          ([u, i]) => u === "/api/notes/canvas-1" && i?.method === "PUT",
        );
        expect(putCall).toBeTruthy();
        const payload = JSON.parse(String(putCall?.[1]?.body ?? "{}")) as { body: string; kind: string };
        expect(payload.kind).toBe("canvas");
        const scene = JSON.parse(payload.body) as { elements: Array<{ id: string }> };
        expect(scene.elements.some((el) => el.id === "stroke-1")).toBe(true);
      },
      { timeout: 2500 },
    );
  });

  it("embeds a live Note card onto the Canvas, persists it, and opens/jumps to the underlying Note on double-click", async () => {
    const canvasNote = {
      id: "canvas-1",
      owner_id: "u1",
      owner_username: "alice",
      title: "Project Canvas",
      body: "",
      kind: "canvas",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T00:00:00Z",
      updated_at: "2026-12-06T00:00:00Z",
    };

    const targetNote = {
      id: "doc-2",
      owner_id: "u1",
      owner_username: "alice",
      title: "Architecture Spec",
      body: "Core service boundaries and API contracts.",
      kind: "document",
      space: "private",
      visibility: "private",
      tags: [],
      created_at: "2026-12-06T00:00:00Z",
      updated_at: "2026-12-06T00:00:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url === "/api/notes" && method === "GET") {
        return new Response(JSON.stringify({ notes: [canvasNote, targetNote] }), { status: 200 });
      }
      if (url === "/api/notebooks" && method === "GET") {
        return new Response(JSON.stringify({ notebooks: [] }), { status: 200 });
      }
      if (url === "/api/tags" && method === "GET") {
        return new Response(JSON.stringify({ tags: [] }), { status: 200 });
      }
      if (url.includes("/backlinks") && method === "GET") {
        return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
      }
      if (url === "/api/notes/canvas-1" && method === "PUT") {
        const sent = JSON.parse(String(init?.body ?? "{}")) as { body?: string };
        return new Response(
          JSON.stringify({
            note: {
              ...canvasNote,
              body: sent.body ?? canvasNote.body,
              updated_at: "2026-12-06T00:01:00Z",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="u1" />);

    await screen.findByTestId("excalidraw-mock");

    // Open Embed Note picker and choose "Architecture Spec"
    await userEvent.click(screen.getByRole("button", { name: /embed note/i }));
    const pickerDialog = await screen.findByRole("dialog", { name: /choose note to embed/i });
    const pickBtn = within(pickerDialog).getByRole("button", { name: /architecture spec/i });
    await userEvent.click(pickBtn);

    // Embedded card appears in the live Embedded Notes strip
    const embeddedCard = await screen.findByTestId("embedded-note-card-doc-2");
    expect(embeddedCard).toHaveTextContent("Architecture Spec");
    expect(embeddedCard).toHaveTextContent("Core service boundaries");

    // Auto-save persists the embedded card customData in scene JSON
    await waitFor(
      () => {
        const putCall = fetchMock.mock.calls.find(
          ([u, i]) => u === "/api/notes/canvas-1" && i?.method === "PUT",
        );
        expect(putCall).toBeTruthy();
        const payload = JSON.parse(String(putCall?.[1]?.body ?? "{}")) as { body: string };
        expect(payload.body).toContain("ollin-note-card");
        expect(payload.body).toContain("doc-2");
      },
      { timeout: 2500 },
    );

    // Double-click the embedded card to inspect it
    await userEvent.dblClick(embeddedCard);
    const dialog = await screen.findByRole("dialog", { name: /inspect embedded note/i });
    expect(dialog).toHaveTextContent("Architecture Spec");
    expect(dialog).toHaveTextContent("Core service boundaries and API contracts.");

    // Click "Open / Edit Note" to jump to the underlying Note
    await userEvent.click(screen.getByRole("button", { name: /open \/ edit note/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Note title")).toHaveValue("Architecture Spec");
    });
  });
});
