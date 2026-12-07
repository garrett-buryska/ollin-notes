import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type MarkdownIt from "markdown-it";
import { useState } from "react";
import {
  deleteAttachment,
  extractAttachmentId,
  type MediaKind,
} from "../../lib/attachments";

function sanitizeMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^(\/api\/attachments\/|https?:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  return "#";
}

function MediaNodeView({ node, deleteNode, editor }: NodeViewProps) {
  const kind = ((node.attrs.kind as MediaKind) || "file") as MediaKind;
  const url = sanitizeMediaUrl((node.attrs.url as string) || "");
  const filename = (node.attrs.filename as string) || "attachment";
  const [removeError, setRemoveError] = useState<string | null>(null);

  async function handleRemove() {
    setRemoveError(null);
    const attachmentId = extractAttachmentId(url);
    if (attachmentId) {
      try {
        await deleteAttachment(attachmentId);
      } catch (err) {
        setRemoveError(err instanceof Error ? err.message : "Delete failed");
        return;
      }
    }
    deleteNode();
  }

  return (
    <NodeViewWrapper
      data-type="media-attachment"
      className="my-3 rounded-lg border p-3"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface-muted, #f2ece0)",
      }}
      contentEditable={false}
    >
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
            style={{
              backgroundColor: "var(--ollin-surface, #fffcf7)",
              color: "var(--ollin-accent, #8c4a2f)",
            }}
          >
            {kind === "audio" ? "Voice Memo" : kind.toUpperCase()}
          </span>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate font-medium underline-offset-2 hover:underline"
            style={{ color: "var(--ollin-ink, #1f1d1a)" }}
          >
            {filename}
          </a>
        </div>
        {editor.isEditable && (
          <button
            type="button"
            aria-label="Remove attachment"
            onClick={() => void handleRemove()}
            className="shrink-0 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-stone-700 hover:bg-stone-100"
          >
            Remove
          </button>
        )}
      </div>

      {removeError && (
        <p role="alert" className="mb-2 text-xs text-red-700">
          {removeError}
        </p>
      )}

      {kind === "image" && (
        <img
          src={url}
          alt={filename}
          className="max-h-96 max-w-full rounded border border-stone-200 object-contain"
        />
      )}

      {kind === "video" && (
        <video
          src={url}
          controls
          className="max-h-96 w-full rounded bg-black"
        />
      )}

      {kind === "audio" && (
        <audio src={url} controls className="w-full" />
      )}

      {kind === "pdf" && (
        <iframe
          src={url}
          title={filename}
          className="h-96 w-full rounded border border-stone-200 bg-white"
        />
      )}

      {kind === "file" && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100"
        >
          Download {filename}
        </a>
      )}
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mediaAttachment: {
      insertMediaAttachment: (attrs: {
        kind: MediaKind;
        url: string;
        filename: string;
        mimeType?: string;
      }) => ReturnType;
    };
  }
}

export const MediaExtension = Node.create({
  name: "mediaAttachment",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      kind: {
        default: "file",
        parseHTML: (el) => el.getAttribute("data-kind") || "file",
        renderHTML: (attrs) => ({ "data-kind": attrs.kind }),
      },
      url: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-url") || "",
        renderHTML: (attrs) => ({ "data-url": attrs.url }),
      },
      filename: {
        default: "attachment",
        parseHTML: (el) => el.getAttribute("data-filename") || "attachment",
        renderHTML: (attrs) => ({ "data-filename": attrs.filename }),
      },
      mimeType: {
        default: "application/octet-stream",
        parseHTML: (el) =>
          el.getAttribute("data-mime-type") || "application/octet-stream",
        renderHTML: (attrs) => ({ "data-mime-type": attrs.mimeType }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="media-attachment"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "media-attachment" }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MediaNodeView);
  },

  addCommands() {
    return {
      insertMediaAttachment:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              kind: attrs.kind,
              url: attrs.url,
              filename: attrs.filename,
              mimeType: attrs.mimeType ?? "application/octet-stream",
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
          node: {
            attrs: {
              kind?: string;
              url?: string;
              filename?: string;
              mimeType?: string;
            };
          },
        ) {
          const kind = (node.attrs.kind || "file").replace(/[|\[\]\n]/g, "").trim();
          const filename = (node.attrs.filename || "attachment")
            .replace(/[|\[\]\n]/g, " ")
            .trim();
          const mimeType = (node.attrs.mimeType || "application/octet-stream")
            .replace(/[|\[\]\n]/g, "")
            .trim();
          const url = (node.attrs.url || "").trim();
          state.write(`:::media[${kind}|${filename}|${mimeType}](${url})`);
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.block.ruler.before(
              "paragraph",
              "ollin_media_attachment",
              (state, startLine, _endLine, silent) => {
                const startPos =
                  state.bMarks[startLine] + state.tShift[startLine];
                const maxPos = state.eMarks[startLine];
                const line = state.src.slice(startPos, maxPos).trim();
                const match =
                  /^:::media\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]\(([^)]+)\)$/.exec(
                    line,
                  );
                if (!match) return false;
                if (silent) return true;

                const token = state.push("ollin_media_open", "div", 1);
                token.attrSet("data-type", "media-attachment");
                token.attrSet("data-kind", match[1].trim() || "file");
                token.attrSet(
                  "data-filename",
                  match[2].trim() || "attachment",
                );
                token.attrSet(
                  "data-mime-type",
                  match[3].trim() || "application/octet-stream",
                );
                token.attrSet("data-url", match[4].trim());
                state.push("ollin_media_close", "div", -1);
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
