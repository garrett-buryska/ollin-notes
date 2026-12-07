import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NoteEditor } from "./NoteEditor";

describe("NoteEditor rich blocks", () => {
  it("renders Callout, Collapsible Toggle, Table, Bookmark Card, and Table of Contents from Markdown", async () => {
    const markdown = [
      "# Project Plan",
      "",
      "[[toc]]",
      "",
      "## Overview",
      "",
      "> [!WARNING]",
      "> Watch out for edge cases.",
      "",
      ":::toggle Troubleshooting steps",
      "Check the server logs first.",
      ":::",
      "",
      "| Feature | Status |",
      "| --- | --- |",
      "| Tables | Ready |",
      "",
      ":::bookmark[Ollin Docs](https://ollin.local/docs) Self-hosted workspace guide",
    ].join("\n");

    const onChange = vi.fn();
    render(<NoteEditor value={markdown} onChange={onChange} />);

    // Callout
    const callout = await screen.findByRole("note", { name: /warning callout/i });
    expect(callout).toHaveTextContent("Watch out for edge cases.");

    // Collapsible Toggle
    const toggleBtn = screen.getByRole("button", { name: /troubleshooting steps/i });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Check the server logs first.")).toBeVisible();

    // Table
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Feature")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();

    // Bookmark Card
    const bookmark = screen.getByRole("link", { name: /ollin docs/i });
    expect(bookmark).toHaveAttribute("href", "https://ollin.local/docs");
    expect(screen.getByText("Self-hosted workspace guide")).toBeInTheDocument();

    // Table of Contents
    const toc = screen.getByRole("navigation", { name: /table of contents/i });
    expect(toc).toHaveTextContent("Project Plan");
    expect(toc).toHaveTextContent("Overview");

    // Verify Markdown round-trip fidelity when Callout variant is changed
    const calloutSelect = screen.getByLabelText(/callout type/i);
    await userEvent.selectOptions(calloutSelect, "tip");
    const lastMarkdown = onChange.mock.calls.at(-1)?.[0] as string;
    expect(lastMarkdown).toContain("[[toc]]");
    expect(lastMarkdown).toContain("> [!TIP]");
    expect(lastMarkdown).toContain(":::toggle Troubleshooting steps");
    expect(lastMarkdown).toContain("| Feature | Status |");
    expect(lastMarkdown).toContain(":::bookmark[Ollin Docs](https://ollin.local/docs)");
  });

  it("renders syntax-highlighted Code Block with language selector and copy button, LaTeX Math, and Mermaid Diagrams", async () => {
    const markdown = [
      "Inline math $E = mc^2$ in a sentence.",
      "",
      "$$",
      "\\int_0^1 x^2 dx = \\frac{1}{3}",
      "$$",
      "",
      "```typescript",
      "const answer: number = 42;",
      "```",
      "",
      "```mermaid",
      "graph TD;",
      "  A-->B;",
      "```",
    ].join("\n");

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const onChange = vi.fn();
    render(<NoteEditor value={markdown} onChange={onChange} />);

    // Inline math & Block math rendered by KaTeX
    const inlineMath = await screen.findByLabelText(/inline math/i);
    expect(inlineMath.querySelector(".katex")).not.toBeNull();

    const blockMath = screen.getByLabelText(/math block/i);
    expect(blockMath.querySelector(".katex")).not.toBeNull();

    // Code block with language selector & copy button
    const langSelect = screen.getByLabelText(/code language/i);
    expect(langSelect).toHaveValue("typescript");

    const copyBtn = screen.getByRole("button", { name: /copy code/i });
    await userEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith("const answer: number = 42;");

    // Mermaid diagram
    const mermaidRegion = screen.getByRole("region", { name: /mermaid diagram/i });
    expect(mermaidRegion).toBeInTheDocument();
  });

  it("opens a filterable /slash command menu to insert blocks and reveals a floating selection toolbar when text is selected", async () => {
    const onChange = vi.fn();
    render(<NoteEditor value="Hello world" onChange={onChange} />);

    const textbox = screen.getByRole("textbox");
    await userEvent.click(textbox);
    await userEvent.keyboard("{Enter}/call");

    const slashMenu = await screen.findByRole("listbox", { name: /slash commands/i });
    expect(slashMenu).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /info callout/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /mermaid diagram/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("option", { name: /info callout/i }));
    expect(screen.queryByRole("listbox", { name: /slash commands/i })).not.toBeInTheDocument();
    expect(await screen.findByRole("note", { name: /info callout/i })).toBeInTheDocument();

    // Selecting text reveals floating selection toolbar
    await userEvent.click(textbox);
    await userEvent.keyboard("{Control>}a{/Control}");

    const selectionToolbar = await screen.findByRole("toolbar", {
      name: /selection formatting/i,
    });
    expect(selectionToolbar).toBeInTheDocument();
  });
});
