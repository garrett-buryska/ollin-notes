import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { APPEARANCE_STORAGE_KEY } from "../lib/appearance";

describe("Theme & Typography Studio (via App)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-paper-texture");
    document.documentElement.removeAttribute("data-corner-radius");
    document.documentElement.removeAttribute("data-font-pairing");
    document.documentElement.removeAttribute("data-page-width");
    document.documentElement.style.cssText = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockAppFetch(initialAppearance?: Record<string, unknown>) {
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
      ...initialAppearance,
    };

    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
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
        return new Response(JSON.stringify({ notes: [] }), {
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
  }

  it("loads /api/appearance on mount, applies CSS tokens, and mirrors to localStorage", async () => {
    mockAppFetch({
      theme_id: "sage-herbarium",
      paper_texture: "dot-grid",
      font_pairing: "editorial",
      font_size_px: 18,
      page_width: "wide",
    });

    render(<App />);

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("sage-herbarium");
    });
    expect(document.documentElement.dataset.paperTexture).toBe("dot-grid");
    expect(document.documentElement.dataset.fontPairing).toBe("editorial");
    expect(document.documentElement.dataset.pageWidth).toBe("wide");
    expect(document.documentElement.style.getPropertyValue("--ollin-font-size")).toBe("18px");

    const stored = JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? "{}") as {
      theme_id?: string;
    };
    expect(stored.theme_id).toBe("sage-herbarium");
  });

  it("opens the Theme & Typography Studio and switches curated themes, textures, typography, and custom colors", async () => {
    const fetchSpy = mockAppFetch();
    const user = userEvent.setup();

    render(<App />);
    await screen.findByText("alice");

    await user.click(screen.getByRole("button", { name: /appearance/i }));
    expect(screen.getByRole("dialog", { name: /theme & typography studio/i })).toBeInTheDocument();

    // Switch curated theme to Nocturne Studio
    await user.click(screen.getByRole("button", { name: /nocturne studio/i }));
    expect(document.documentElement.dataset.theme).toBe("nocturne-studio");

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/appearance",
        expect.objectContaining({ method: "PUT", credentials: "same-origin" }),
      );
    });

    // Switch paper texture to Ruled
    await user.click(screen.getByRole("button", { name: /^ruled$/i }));
    expect(document.documentElement.dataset.paperTexture).toBe("ruled");

    // Switch corner radius to Rounded
    await user.click(screen.getByRole("button", { name: /^rounded$/i }));
    expect(document.documentElement.dataset.cornerRadius).toBe("rounded");

    // Switch font pairing to Atelier Mono
    await user.click(screen.getByRole("button", { name: /atelier mono/i }));
    expect(document.documentElement.dataset.fontPairing).toBe("atelier-mono");

    // Switch page width to Wide
    await user.click(screen.getByRole("button", { name: /^wide$/i }));
    expect(document.documentElement.dataset.pageWidth).toBe("wide");

    // Adjust font size slider
    const fontSizeInput = screen.getByLabelText(/font size/i);
    fireEvent.change(fontSizeInput, { target: { value: "20" } });
    expect(document.documentElement.style.getPropertyValue("--ollin-font-size")).toBe("20px");

    // Set custom accent color
    const accentInput = screen.getByLabelText(/accent color/i);
    fireEvent.change(accentInput, { target: { value: "#c05621" } });
    expect(document.documentElement.style.getPropertyValue("--ollin-accent")).toBe("#c05621");

    await waitFor(() => {
      expect(screen.getByText(/synced to your appearance profile/i)).toBeInTheDocument();
    });

    // Reset to defaults
    await user.click(screen.getByRole("button", { name: /reset to defaults/i }));
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("vellum-paper");
    });
    expect(document.documentElement.style.getPropertyValue("--ollin-accent")).toBe("");
  });
});
