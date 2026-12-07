import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import katex from "katex";
import type MarkdownIt from "markdown-it";
import { useState } from "react";

function renderLatex(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex || "\\text{ }", {
    displayMode,
    throwOnError: false,
    strict: false,
  });
}

function InlineMathNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const latex = (node.attrs.latex as string) || "";
  const [editing, setEditing] = useState(false);

  return (
    <NodeViewWrapper
      as="span"
      aria-label="Inline math"
      className="inline-flex items-center rounded px-1 py-0.5 align-baseline"
      style={{ backgroundColor: "var(--ollin-surface-muted, #f2ece0)" }}
      contentEditable={false}
    >
      {editing && editor.isEditable ? (
        <input
          type="text"
          aria-label="Edit inline math"
          value={latex}
          onChange={(e) => updateAttributes({ latex: e.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          autoFocus
          className="w-36 rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-xs"
        />
      ) : (
        <span
          onClick={() => editor.isEditable && setEditing(true)}
          className={editor.isEditable ? "cursor-pointer" : ""}
          dangerouslySetInnerHTML={{ __html: renderLatex(latex, false) }}
        />
      )}
    </NodeViewWrapper>
  );
}

function BlockMathNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const latex = (node.attrs.latex as string) || "";
  const [editing, setEditing] = useState(false);

  return (
    <NodeViewWrapper
      aria-label="Math block"
      className="my-3 rounded-lg border p-3"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface-muted, #f2ece0)",
      }}
      contentEditable={false}
    >
      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-stone-500">
        <span>LaTeX Math</span>
        {editor.isEditable && (
          <button
            type="button"
            onClick={() => setEditing((prev) => !prev)}
            className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-medium normal-case text-stone-700"
          >
            {editing ? "Preview" : "Edit"}
          </button>
        )}
      </div>
      {editing && editor.isEditable ? (
        <textarea
          aria-label="Edit math block"
          value={latex}
          onChange={(e) => updateAttributes({ latex: e.target.value })}
          rows={3}
          className="w-full rounded border border-stone-300 bg-white p-2 font-mono text-xs"
        />
      ) : (
        <div
          className="overflow-x-auto py-1 text-center"
          dangerouslySetInnerHTML={{ __html: renderLatex(latex, true) }}
        />
      )}
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    inlineMath: {
      insertInlineMath: (latex?: string) => ReturnType;
    };
    blockMath: {
      insertBlockMath: (latex?: string) => ReturnType;
    };
  }
}

export const InlineMathExtension = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: "x^2",
        parseHTML: (el) => el.getAttribute("data-latex") || "",
        renderHTML: (attrs) => ({ "data-latex": attrs.latex as string }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "inline-math" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineMathNodeView);
  },

  addCommands() {
    return {
      insertInlineMath:
        (latex = "x^2") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { latex },
          }),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: { write: (text: string) => void },
          node: { attrs: { latex?: string } },
        ) {
          state.write(`$${node.attrs.latex || ""}$`);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.inline.ruler.after("escape", "ollin_inline_math", (state, silent) => {
              if (state.src[state.pos] !== "$") return false;
              if (state.src[state.pos + 1] === "$") return false;

              const start = state.pos + 1;
              let end = start;
              while (end < state.posMax) {
                if (state.src[end] === "$" && state.src[end - 1] !== "\\") {
                  break;
                }
                end++;
              }
              if (end >= state.posMax || end === start) return false;
              const content = state.src.slice(start, end);
              if (content.includes("\n")) return false;

              if (!silent) {
                const open = state.push("ollin_inline_math_open", "span", 1);
                open.attrSet("data-type", "inline-math");
                open.attrSet("data-latex", content);
                state.push("ollin_inline_math_close", "span", -1);
              }
              state.pos = end + 1;
              return true;
            });
          },
        },
      },
    };
  },
});

export const BlockMathExtension = Node.create({
  name: "blockMath",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: "\\int_0^1 x^2 dx",
        parseHTML: (el) => el.getAttribute("data-latex") || "",
        renderHTML: (attrs) => ({ "data-latex": attrs.latex as string }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="block-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "block-math" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BlockMathNodeView);
  },

  addCommands() {
    return {
      insertBlockMath:
        (latex = "\\int_0^1 x^2 dx") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { latex },
          }),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (text: string) => void;
            closeBlock: (node: unknown) => void;
          },
          node: { attrs: { latex?: string } },
        ) {
          state.write(`$$\n${node.attrs.latex || ""}\n$$`);
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.block.ruler.before(
              "fence",
              "ollin_block_math",
              (state, startLine, endLine, silent) => {
                const startPos = state.bMarks[startLine] + state.tShift[startLine];
                const maxPos = state.eMarks[startLine];
                const firstLine = state.src.slice(startPos, maxPos).trim();
                if (!firstLine.startsWith("$$")) return false;
                if (silent) return true;

                // Single-line $$...$$
                if (firstLine.length > 2 && firstLine.endsWith("$$")) {
                  const latex = firstLine.slice(2, -2).trim();
                  const open = state.push("ollin_block_math_open", "div", 1);
                  open.attrSet("data-type", "block-math");
                  open.attrSet("data-latex", latex);
                  state.push("ollin_block_math_close", "div", -1);
                  state.line = startLine + 1;
                  return true;
                }

                let nextLine = startLine + 1;
                let foundClose = false;
                const lines: string[] = [];
                while (nextLine < endLine) {
                  const pos = state.bMarks[nextLine] + state.tShift[nextLine];
                  const end = state.eMarks[nextLine];
                  const line = state.src.slice(pos, end);
                  if (line.trim() === "$$") {
                    foundClose = true;
                    break;
                  }
                  lines.push(line);
                  nextLine++;
                }
                if (!foundClose) return false;

                const open = state.push("ollin_block_math_open", "div", 1);
                open.attrSet("data-type", "block-math");
                open.attrSet("data-latex", lines.join("\n"));
                state.push("ollin_block_math_close", "div", -1);
                state.line = nextLine + 1;
                return true;
              },
            );
          },
        },
      },
    };
  },
});
