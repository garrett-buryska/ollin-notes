import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type MarkdownIt from "markdown-it";

function ToggleNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const open = Boolean(node.attrs.open);
  const title = (node.attrs.title as string) || "Toggle";

  return (
    <NodeViewWrapper
      data-type="toggle"
      className="my-3 rounded-lg border px-3.5 py-2.5"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface, #fffdf8)",
      }}
    >
      <div className="flex items-center gap-2" contentEditable={false}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={title}
          onClick={() => updateAttributes({ open: !open })}
          className="inline-flex items-center gap-1.5 text-left text-sm font-semibold"
          style={{ color: "var(--ollin-ink, #231f1b)" }}
        >
          <span aria-hidden="true" className="text-xs">
            {open ? "▼" : "▶"}
          </span>
          <span>{title}</span>
        </button>
        {editor.isEditable && (
          <input
            type="text"
            aria-label="Toggle heading"
            value={title}
            onChange={(e) => updateAttributes({ title: e.target.value })}
            className="ml-auto rounded border border-stone-300 bg-white px-2 py-0.5 text-xs text-stone-700"
            placeholder="Toggle title"
          />
        )}
      </div>
      <div
        className="mt-2 pl-5 text-sm"
        style={{ display: open ? "block" : "none" }}
      >
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggleBlock: {
      insertToggle: (attrs?: { title?: string; open?: boolean }) => ReturnType;
    };
  }
}

export const ToggleExtension = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      title: {
        default: "Toggle",
        parseHTML: (el) => el.getAttribute("data-title") || "Toggle",
        renderHTML: (attrs) => ({ "data-title": attrs.title as string }),
      },
      open: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-open") === "true",
        renderHTML: (attrs) => ({ "data-open": attrs.open ? "true" : "false" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "toggle" }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleNodeView);
  },

  addCommands() {
    return {
      insertToggle:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              title: attrs?.title ?? "Toggle",
              open: attrs?.open ?? true,
            },
            content: [{ type: "paragraph" }],
          }),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (text: string) => void;
            renderContent: (node: unknown) => void;
            ensureNewLine: () => void;
            closeBlock: (node: unknown) => void;
          },
          node: { attrs: { title?: string } },
        ) {
          const title = (node.attrs.title || "Toggle").replace(/\n/g, " ").trim();
          state.write(`:::toggle ${title}\n`);
          state.renderContent(node);
          state.ensureNewLine();
          state.write(":::");
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.block.ruler.before(
              "fence",
              "ollin_toggle",
              (state, startLine, endLine, silent) => {
                const startPos = state.bMarks[startLine] + state.tShift[startLine];
                const maxPos = state.eMarks[startLine];
                const firstLine = state.src.slice(startPos, maxPos);
                const match = /^:::toggle(?:\s+(.*))?$/.exec(firstLine.trim());
                if (!match) return false;
                if (silent) return true;

                let nextLine = startLine + 1;
                let foundClose = false;
                while (nextLine < endLine) {
                  const pos = state.bMarks[nextLine] + state.tShift[nextLine];
                  const end = state.eMarks[nextLine];
                  if (state.src.slice(pos, end).trim() === ":::") {
                    foundClose = true;
                    break;
                  }
                  nextLine++;
                }
                if (!foundClose) return false;

                const title = (match[1] ?? "Toggle").trim() || "Toggle";
                const openToken = state.push("ollin_toggle_open", "div", 1);
                openToken.attrSet("data-type", "toggle");
                openToken.attrSet("data-title", title);
                openToken.attrSet("data-open", "false");

                const oldParent = state.parentType;
                const oldLineMax = state.lineMax;
                state.lineMax = nextLine;
                state.md.block.tokenize(state, startLine + 1, nextLine);
                state.parentType = oldParent;
                state.lineMax = oldLineMax;

                state.push("ollin_toggle_close", "div", -1);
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
