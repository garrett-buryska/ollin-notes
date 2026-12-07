import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import { useEffect, useState } from "react";

interface HeadingEntry {
  level: number;
  text: string;
  pos: number;
}

function TableOfContentsNodeView({ editor }: NodeViewProps) {
  const [headings, setHeadings] = useState<HeadingEntry[]>([]);

  useEffect(() => {
    const collect = () => {
      const next: HeadingEntry[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") {
          const text = node.textContent.trim();
          if (text) {
            next.push({
              level: Number(node.attrs.level) || 1,
              text,
              pos,
            });
          }
        }
      });
      setHeadings(next);
    };

    collect();
    editor.on("update", collect);
    return () => {
      editor.off("update", collect);
    };
  }, [editor]);

  return (
    <NodeViewWrapper
      data-type="table-of-contents"
      className="my-3 rounded-lg border px-4 py-3"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface-muted, #f2ece0)",
      }}
      contentEditable={false}
    >
      <nav aria-label="Table of contents">
        <div
          className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
        >
          Table of Contents
        </div>
        {headings.length === 0 ? (
          <p
            className="text-xs"
            style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
          >
            Add headings to populate the table of contents.
          </p>
        ) : (
          <ul className="space-y-1 text-xs">
            {headings.map((h, i) => (
              <li
                key={`${h.pos}-${i}`}
                style={{ paddingLeft: `${(h.level - 1) * 12}px` }}
              >
                <button
                  type="button"
                  onClick={() => {
                    editor.chain().focus().setTextSelection(h.pos + 1).run();
                  }}
                  className="text-left hover:underline"
                  style={{ color: "var(--ollin-ink, #231f1b)" }}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tableOfContents: {
      insertTableOfContents: () => ReturnType;
    };
  }
}

export const TableOfContentsExtension = Node.create({
  name: "tableOfContents",
  group: "block",
  atom: true,

  parseHTML() {
    return [{ tag: 'div[data-type="table-of-contents"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "table-of-contents" }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TableOfContentsNodeView);
  },

  addCommands() {
    return {
      insertTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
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
          node: unknown,
        ) {
          state.write("[[toc]]");
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.block.ruler.before(
              "paragraph",
              "ollin_toc",
              (state, startLine, _endLine, silent) => {
                const startPos = state.bMarks[startLine] + state.tShift[startLine];
                const maxPos = state.eMarks[startLine];
                const line = state.src.slice(startPos, maxPos).trim();
                if (line !== "[[toc]]") return false;
                if (silent) return true;

                const token = state.push("ollin_toc_open", "div", 1);
                token.attrSet("data-type", "table-of-contents");
                state.push("ollin_toc_close", "div", -1);
                state.line = startLine + 1;
                return true;
              },
            );
          },
        },
      },
    };
  },
});
