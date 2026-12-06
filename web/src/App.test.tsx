import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App, { resolveCoreOrigin } from "./App";

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads /api/me and /api/members and renders NotesView", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (url === "/api/me") {
        return new Response(
          JSON.stringify({ member: { id: "m1", username: "alice", role: "member" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/members") {
        return new Response(
          JSON.stringify({
            members: [
              { id: "m1", username: "alice", role: "member" },
              { id: "m2", username: "bob", role: "admin" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("/api/notes")) {
        return new Response(JSON.stringify({ notes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("alice")).toBeInTheDocument();
    });
    expect(screen.getByText("2 Household Members")).toBeInTheDocument();
    expect(screen.getByText("Ollin Notes")).toBeInTheDocument();
  });

  it("shows auth error when /api/me returns 401", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Authentication required via Ollin Core")).toBeInTheDocument();
    });
  });

  it("derives Ollin Core origin and renders <ollin-app-launcher> in the header", async () => {
    expect(
      resolveCoreOrigin({ protocol: "https:", hostname: "notes.example.com", port: "" }),
    ).toBe("https://ollin.example.com");
    expect(
      resolveCoreOrigin({ protocol: "http:", hostname: "notes.localhost", port: "8080" }),
    ).toBe("http://ollin.localhost:8080");
    expect(
      resolveCoreOrigin({ protocol: "http:", hostname: "localhost", port: "5173" }),
    ).toBe("");

    vi.stubGlobal("location", {
      ...window.location,
      protocol: "https:",
      hostname: "notes.example.com",
      port: "",
      origin: "https://notes.example.com",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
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
      if (url.startsWith("/api/notes")) {
        return new Response(JSON.stringify({ notes: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      const launcher = document.querySelector("header ollin-app-launcher");
      expect(launcher).not.toBeNull();
      expect(launcher?.getAttribute("theme")).toBe("light");
      expect(launcher?.getAttribute("core-url")).toBe("https://ollin.example.com");
    });

    const script = document.head.querySelector('script[src="https://ollin.example.com/launcher.js"]');
    expect(script).not.toBeNull();
  });
});
