import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import { useState } from "react";

function sanitizeBookmarkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^(https?:\/\/|\/)/i.test(trimmed)) {
    return trimmed;
  }
  return "#";
}

function BookmarkNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const url = (node.attrs.url as string) || "https://example.com";
  const title = (node.attrs.title as string) || url;
  const description = (node.attrs.description as string) || "";
  const [editing, setEditing] = useState(false);

  return (
    <NodeViewWrapper
      data-type="bookmark"
      className="my-3 rounded-lg border p-3"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface-muted, #f2ece0)",
      }}
      contentEditable={false}
    >
      {editing && editor.isEditable ? (
        <div className="space-y-2 text-xs">
          <input
            type="text"
            aria-label="Bookmark title"
            value={title}
            onChange={(e) => updateAttributes({ title: e.target.value })}
            placeholder="Title"
            className="w-full rounded border border-stone-300 bg-white px-2 py-1"
          />
          <input
            type="url"
            aria-label="Bookmark URL"
            value={url}
            onChange={(e) => updateAttributes({ url: e.target.value })}
            placeholder="https://example.com"
            className="w-full rounded border border-stone-300 bg-white px-2 py-1"
          />
          <input
            type="text"
            aria-label="Bookmark description"
            value={description}
            onChange={(e) => updateAttributes({ description: e.target.value })}
            placeholder="Optional description"
            className="w-full rounded border border-stone-300 bg-white px-2 py-1"
          />
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded bg-stone-900 px-2.5 py-1 font-medium text-white"
          >
            Done
          </button>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <a
              href={sanitizeBookmarkUrl(url)}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate text-sm font-semibold underline-offset-2 hover:underline"
              style={{ color: "var(--ollin-accent, #8c4a2f)" }}
            >
              {title}
            </a>
            {description && (
              <p
                className="mt-0.5 text-xs"
                style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
              >
                {description}
              </p>
            )}
            <span
              className="mt-1 block truncate text-[11px]"
              style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
            >
              {url}
            </span>
          </div>
          {editor.isEditable && (
            <button
              type="button"
              aria-label="Edit bookmark"
              onClick={() => setEditing(true)}
              className="shrink-0 rounded border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
            >
              Edit
            </button>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    bookmark: {
      insertBookmark: (attrs?: {
        url?: string;
        title?: string;
        description?: string;
      }) => ReturnType;
    };
  }
}

export const BookmarkExtension = Node.create({
  name: "bookmark",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      url: {
        default: "https://example.com",
        parseHTML: (el) => el.getAttribute("data-url") || "https://example.com",
        renderHTML: (attrs) => ({ "data-url": attrs.url as string }),
      },
      title: {
        default: "Bookmark",
        parseHTML: (el) => el.getAttribute("data-title") || "Bookmark",
        renderHTML: (attrs) => ({ "data-title": attrs.title as string }),
      },
      description: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-description") || "",
        renderHTML: (attrs) => ({
          "data-description": attrs.description as string,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="bookmark"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "bookmark" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BookmarkNodeView);
  },

  addCommands() {
    return {
      insertBookmark:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              url: attrs?.url ?? "https://example.com",
              title: attrs?.title ?? "Bookmark",
              description: attrs?.description ?? "",
            },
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
          node: { attrs: { url?: string; title?: string; description?: string } },
        ) {
          const title = (node.attrs.title || "Bookmark").replace(/[\[\]\n]/g, " ").trim();
          const url = (node.attrs.url || "https://example.com").trim();
          const desc = (node.attrs.description || "").replace(/\n/g, " ").trim();
          state.write(`:::bookmark[${title}](${url})${desc ? ` ${desc}` : ""}`);
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.block.ruler.before(
              "paragraph",
              "ollin_bookmark",
              (state, startLine, _endLine, silent) => {
                const startPos = state.bMarks[startLine] + state.tShift[startLine];
                const maxPos = state.eMarks[startLine];
                const line = state.src.slice(startPos, maxPos).trim();
                const match = /^:::bookmark\[([^\]]*)\]\(([^)]+)\)(?:\s+(.*))?$/.exec(
                  line,
                );
                if (!match) return false;
                if (silent) return true;

                const token = state.push("ollin_bookmark_open", "div", 1);
                token.attrSet("data-type", "bookmark");
                token.attrSet("data-title", match[1].trim() || match[2].trim());
                token.attrSet("data-url", match[2].trim());
                token.attrSet("data-description", (match[3] ?? "").trim());
                state.push("ollin_bookmark_close", "div", -1);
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
