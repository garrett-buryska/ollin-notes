import { useEffect, useRef } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotesView, type Note } from "./NotesView";

// jsdom Excalidraw shim: exposes excalidrawAPI, theme, initialData, and canvas interactions.
vi.mock("@excalidraw/excalidraw", () => {
  return {
    Excalidraw: ({
      theme,
      initialData,
      onChange,
      viewModeEnabled,
      excalidrawAPI,
    }: {
      theme?: "light" | "dark";
      initialData?: { elements?: Array<Record<string, unknown>>; appState?: Record<string, unknown>; files?: Record<string, unknown> };
      onChange?: (elements: unknown[], appState: Record<string, unknown>, files: Record<string, unknown>) => void;
      viewModeEnabled?: boolean;
      excalidrawAPI?: (api: Record<string, unknown>) => void;
    }) => {
      const elementsRef = useRef<Array<Record<string, unknown>>>(initialData?.elements ?? []);
      const appStateRef = useRef<Record<string, unknown>>({
        ...(initialData?.appState ?? {}),
        selectedElementIds: {},
      });
      const filesRef = useRef<Record<string, unknown>>(initialData?.files ?? {});

      const apiCallbackRef = useRef(excalidrawAPI);
      apiCallbackRef.current = excalidrawAPI;

      useEffect(() => {
        apiCallbackRef.current?.({
          getSceneElements: () => elementsRef.current,
          getAppState: () => appStateRef.current,
          getFiles: () => filesRef.current,
          updateScene: (next: { elements?: Array<Record<string, unknown>>; appState?: Record<string, unknown> }) => {
            if (next.elements) elementsRef.current = next.elements;
            if (next.appState) appStateRef.current = { ...appStateRef.current, ...next.appState };
          },
        });
      }, []);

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
            onClick={() => {
              const next = [
                ...elementsRef.current,
                { id: "stroke-1", type: "freedraw", x: 10, y: 20, width: 100, height: 40 },
              ];
              elementsRef.current = next;
              onChange?.(next, appStateRef.current, filesRef.current);
            }}
          >
            Simulate Draw
          </button>
          <button
            type="button"
            onClick={() => {
              const first = elementsRef.current[0];
              if (first && typeof first.id === "string") {
                appStateRef.current = { ...appStateRef.current, selectedElementIds: { [first.id]: true } };
              }
            }}
          >
            Select First Element
          </button>
        </div>
      );
    },
  };
});

function createCanvasFetchMock(initialNotes: Note[]) {
  const store = [...initialNotes];
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";

    if (url === "/api/notes" && method === "GET") {
      return new Response(JSON.stringify({ notes: store }), { status: 200 });
    }
    if (url === "/api/notes" && method === "POST") {
      const sent = JSON.parse(String(init?.body ?? "{}")) as Partial<Note>;
      const created: Note = {
        id: "canvas-created-1",
        owner_id: "u1",
        owner_username: "alice",
        title: sent.title ?? "Untitled",
        body: sent.body ?? "",
        kind: sent.kind ?? "canvas",
        space: sent.space ?? "private",
        visibility: sent.visibility ?? "private",
        tags: sent.tags ?? [],
        created_at: "2026-12-06T00:00:00Z",
        updated_at: "2026-12-06T00:00:00Z",
      };
      store.unshift(created);
      return new Response(JSON.stringify({ note: created }), { status: 201 });
    }
    if (url.startsWith("/api/notes/") && !url.includes("/backlinks") && method === "PUT") {
      const id = url.replace("/api/notes/", "");
      const sent = JSON.parse(String(init?.body ?? "{}")) as Partial<Note>;
      const idx = store.findIndex((n) => n.id === id);
      const updated = {
        ...(idx >= 0 ? store[idx] : store[0]),
        body: sent.body ?? store[idx]?.body ?? "",
        kind: sent.kind ?? store[idx]?.kind ?? "canvas",
        updated_at: "2026-12-06T00:01:00Z",
      };
      if (idx >= 0) store[idx] = updated;
      return new Response(JSON.stringify({ note: updated }), { status: 200 });
    }
    if (url === "/api/notebooks" || url === "/api/tags") {
      return new Response(JSON.stringify(url === "/api/notebooks" ? { notebooks: [] } : { tags: [] }), { status: 200 });
    }
    if (url.includes("/backlinks")) {
      return new Response(JSON.stringify({ backlinks: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

describe("Spatial Canvas (via NotesView)", () => {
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
      appState: { viewBackgroundColor: "#faf7f0" },
      files: {},
    });

    const canvasNote: Note = {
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

    const fetchMock = createCanvasFetchMock([canvasNote]);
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

    const excalidraw = await screen.findByTestId("excalidraw-mock");
    expect(excalidraw).toHaveAttribute("data-theme", "dark");
    expect(excalidraw).toHaveAttribute("data-bg", "#16181d");
    expect(excalidraw).toHaveAttribute("data-element-count", "1");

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

  it("embeds a live Note onto the Canvas, persists it, and opens/jumps to the underlying Note on double-click", async () => {
    const canvasNote: Note = {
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

    const targetNote: Note = {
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

    const fetchMock = createCanvasFetchMock([canvasNote, targetNote]);
    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="u1" />);

    await screen.findByTestId("excalidraw-mock");

    // Open Embed Note picker and choose "Architecture Spec"
    await userEvent.click(screen.getByRole("button", { name: /embed note/i }));
    const pickerDialog = await screen.findByRole("dialog", { name: /choose note to embed/i });
    await userEvent.click(within(pickerDialog).getByRole("button", { name: /architecture spec/i }));

    // Auto-save persists the embedded Note metadata in scene JSON
    await waitFor(
      () => {
        const putCall = fetchMock.mock.calls.find(
          ([u, i]) => u === "/api/notes/canvas-1" && i?.method === "PUT",
        );
        expect(putCall).toBeTruthy();
        const payload = JSON.parse(String(putCall?.[1]?.body ?? "{}")) as { body: string };
        expect(payload.body).toContain("ollin-note-embed");
        expect(payload.body).toContain("doc-2");
      },
      { timeout: 2500 },
    );

    // Select the embedded element on the Excalidraw canvas and double-click the canvas workspace
    await userEvent.click(screen.getByRole("button", { name: /select first element/i }));
    fireEvent.doubleClick(screen.getByTestId("canvas-workspace"));

    const dialog = await screen.findByRole("dialog", { name: /inspect embedded note/i });
    expect(dialog).toHaveTextContent("Architecture Spec");
    expect(dialog).toHaveTextContent("Core service boundaries and API contracts.");

    // Click "Open / Edit Note" to jump to the underlying Note
    await userEvent.click(screen.getByRole("button", { name: /open \/ edit note/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Note title")).toHaveValue("Architecture Spec");
    });
  });

  it("creates a new canvas Note from the UI and renders Excalidraw", async () => {
    const fetchMock = createCanvasFetchMock([]);
    vi.stubGlobal("fetch", fetchMock);

    render(<NotesView currentMemberId="u1" />);

    await userEvent.click(await screen.findByRole("button", { name: /new note/i }));
    await userEvent.type(screen.getByLabelText("Note title"), "Fresh Canvas");
    await userEvent.selectOptions(screen.getByLabelText("Note kind"), "canvas");

    expect(await screen.findByTestId("excalidraw-mock")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([u, i]) => u === "/api/notes" && i?.method === "POST",
      );
      expect(postCall).toBeTruthy();
      const payload = JSON.parse(String(postCall?.[1]?.body ?? "{}")) as { title: string; kind: string };
      expect(payload.title).toBe("Fresh Canvas");
      expect(payload.kind).toBe("canvas");
    });
  });
});
