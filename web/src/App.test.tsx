import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
});
