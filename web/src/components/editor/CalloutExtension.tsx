import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type MarkdownIt from "markdown-it";

export type CalloutVariant = "info" | "warning" | "tip" | "quote";

const CALLOUT_META: Record<
  CalloutVariant,
  { label: string; badge: string; border: string; bg: string }
> = {
  info: {
    label: "Info",
    badge: "i",
    border: "#3b82f6",
    bg: "rgba(59, 130, 246, 0.08)",
  },
  warning: {
    label: "Warning",
    badge: "!",
    border: "#d97706",
    bg: "rgba(217, 119, 6, 0.09)",
  },
  tip: {
    label: "Tip",
    badge: "★",
    border: "#059669",
    bg: "rgba(5, 150, 105, 0.08)",
  },
  quote: {
    label: "Quote",
    badge: "“",
    border: "var(--ollin-accent, #8c4a2f)",
    bg: "var(--ollin-surface-muted, #f2ece0)",
  },
};

function normalizeVariant(raw: string | undefined): CalloutVariant {
  const lower = (raw ?? "info").toLowerCase();
  if (lower === "warning" || lower === "tip" || lower === "quote" || lower === "info") {
    return lower;
  }
  return "info";
}

function CalloutNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const variant = normalizeVariant(node.attrs.variant as string | undefined);
  const meta = CALLOUT_META[variant];
  const editable = editor.isEditable;

  return (
    <NodeViewWrapper
      role="note"
      aria-label={`${meta.label} callout`}
      data-callout-variant={variant}
      className="my-3 rounded-lg border-l-4 px-3.5 py-2.5"
      style={{
        borderLeftColor: meta.border,
        backgroundColor: meta.bg,
      }}
    >
      <div
        className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold"
        contentEditable={false}
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
            style={{ backgroundColor: meta.border }}
          >
            {meta.badge}
          </span>
          <span>{meta.label}</span>
        </span>
        {editable && (
          <select
            aria-label="Callout type"
            value={variant}
            onChange={(e) => updateAttributes({ variant: e.target.value })}
            className="rounded border border-stone-300 bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-stone-700"
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="tip">Tip</option>
            <option value="quote">Quote</option>
          </select>
        )}
      </div>
      <NodeViewContent className="callout-content text-sm" />
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (attrs?: { variant?: CalloutVariant }) => ReturnType;
    };
  }
}

export const CalloutExtension = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info",
        parseHTML: (element) =>
          normalizeVariant(element.getAttribute("data-variant") ?? undefined),
        renderHTML: (attributes) => ({
          "data-variant": normalizeVariant(attributes.variant as string | undefined),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "callout" }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },

  addCommands() {
    return {
      setCallout:
        (attrs) =>
        ({ commands }) =>
          commands.wrapIn(this.name, {
            variant: normalizeVariant(attrs?.variant),
          }),
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (text: string) => void;
            wrapBlock: (
              delim: string,
              firstDelim: string | null,
              node: unknown,
              fn: () => void,
            ) => void;
            renderContent: (node: unknown) => void;
          },
          node: { attrs: { variant?: string } },
        ) {
          const variant = normalizeVariant(node.attrs.variant).toUpperCase();
          state.wrapBlock("> ", null, node, () => {
            state.write(`[!${variant}]\n`);
            state.renderContent(node);
          });
        },
        parse: {
          setup(_md: MarkdownIt) {},
          updateDOM(element: HTMLElement) {
            const blockquotes = Array.from(element.querySelectorAll("blockquote"));
            for (const bq of blockquotes) {
              const firstP = bq.firstElementChild;
              if (!firstP || firstP.tagName !== "P") continue;
              const html = firstP.innerHTML;
              const match = /^\[!(INFO|WARNING|TIP|QUOTE)\](?:<br\s*\/?>|\s+)?([\s\S]*)$/i.exec(
                html.trim(),
              );
              if (!match) continue;

              const variant = match[1].toLowerCase();
              const rest = match[2].trim();
              const wrapper = element.ownerDocument.createElement("div");
              wrapper.setAttribute("data-type", "callout");
              wrapper.setAttribute("data-variant", variant);

              if (rest) {
                firstP.innerHTML = rest;
              } else {
                firstP.remove();
              }

              while (bq.firstChild) {
                wrapper.appendChild(bq.firstChild);
              }
              if (!wrapper.firstElementChild) {
                const p = element.ownerDocument.createElement("p");
                wrapper.appendChild(p);
              }
              bq.replaceWith(wrapper);
            }
          },
        },
      },
    };
  },
});
