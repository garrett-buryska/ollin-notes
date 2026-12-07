import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { common, createLowlight } from "lowlight";
import { useState } from "react";

const lowlight = createLowlight(common);

const LANGUAGES = [
  "",
  "bash",
  "css",
  "go",
  "html",
  "javascript",
  "json",
  "markdown",
  "python",
  "rust",
  "sql",
  "typescript",
  "yaml",
];

function CodeBlockNodeView({
  node,
  updateAttributes,
  editor,
}: NodeViewProps) {
  const language = (node.attrs.language as string) || "";
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(node.textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <NodeViewWrapper
      className="my-3 overflow-hidden rounded-lg border"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface-muted, #f2ece0)",
      }}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
        style={{ borderColor: "var(--ollin-border, #e4dccb)" }}
        contentEditable={false}
      >
        <select
          aria-label="Code language"
          value={language}
          disabled={!editor.isEditable}
          onChange={(e) => updateAttributes({ language: e.target.value })}
          className="rounded border border-stone-300 bg-white px-2 py-0.5 text-xs text-stone-800 disabled:opacity-70"
        >
          <option value="">Plain text</option>
          {LANGUAGES.filter(Boolean).map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
          {language && !LANGUAGES.includes(language) && (
            <option value={language}>{language}</option>
          )}
        </select>

        <button
          type="button"
          aria-label="Copy code"
          onClick={() => void handleCopy()}
          className="rounded border border-stone-300 bg-white px-2 py-0.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        className="overflow-x-auto p-3 text-xs leading-relaxed"
        style={{ fontFamily: "var(--ollin-font-mono, monospace)" }}
      >
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlockExtension = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },
}).configure({
  lowlight,
});
