import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import mermaid from "mermaid";
import { useEffect, useId, useState } from "react";

let mermaidInitialized = false;

function ensureMermaidInit() {
  if (mermaidInitialized) return;
  mermaidInitialized = true;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "neutral",
  });
}

function MermaidNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const code = (node.attrs.code as string) || "graph TD;\n  A-->B;";
  const [editing, setEditing] = useState(false);
  const [svg, setSvg] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);
  const rawId = useId();
  const renderId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    let cancelled = false;
    ensureMermaidInit();
    mermaid
      .render(renderId, code)
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg);
          setRenderError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSvg("");
          setRenderError(
            err instanceof Error ? err.message : "Unable to render Mermaid diagram",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, renderId]);

  return (
    <NodeViewWrapper
      role="region"
      aria-label="Mermaid diagram"
      className="my-3 rounded-lg border p-3"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface, #fffdf8)",
      }}
      contentEditable={false}
    >
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-stone-500">
        <span>Mermaid Diagram</span>
        {editor.isEditable && (
          <button
            type="button"
            onClick={() => setEditing((prev) => !prev)}
            className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-medium normal-case text-stone-700"
          >
            {editing ? "Preview" : "Edit source"}
          </button>
        )}
      </div>

      {editing && editor.isEditable ? (
        <textarea
          aria-label="Mermaid source"
          value={code}
          onChange={(e) => updateAttributes({ code: e.target.value })}
          rows={5}
          className="w-full rounded border border-stone-300 bg-white p-2 font-mono text-xs"
        />
      ) : svg ? (
        <div
          className="overflow-x-auto"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <pre className="overflow-x-auto rounded bg-stone-100 p-2 font-mono text-xs text-stone-700">
          {renderError ? `${renderError}\n\n${code}` : code}
        </pre>
      )}
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    mermaidBlock: {
      insertMermaid: (code?: string) => ReturnType;
    };
  }
}

export const MermaidExtension = Node.create({
  name: "mermaidBlock",
  group: "block",
  atom: true,
  priority: 1000,

  addAttributes() {
    return {
      code: {
        default: "graph TD;\n  A-->B;",
        parseHTML: (el) => el.getAttribute("data-code") || "",
        renderHTML: (attrs) => ({ "data-code": attrs.code as string }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mermaid-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-type": "mermaid-block" }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidNodeView);
  },

  addCommands() {
    return {
      insertMermaid:
        (code = "graph TD;\n  A-->B;") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { code },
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
          node: { attrs: { code?: string } },
        ) {
          state.write("```mermaid\n");
          state.write((node.attrs.code || "").trimEnd());
          state.write("\n```");
          state.closeBlock(node);
        },
        parse: {
          updateDOM(element: HTMLElement) {
            const mermaidCodes = Array.from(
              element.querySelectorAll("pre > code.language-mermaid"),
            );
            for (const codeEl of mermaidCodes) {
              const pre = codeEl.parentElement;
              if (!pre) continue;
              const div = element.ownerDocument.createElement("div");
              div.setAttribute("data-type", "mermaid-block");
              div.setAttribute("data-code", (codeEl.textContent || "").trimEnd());
              pre.replaceWith(div);
            }
          },
        },
      },
    };
  },
});
