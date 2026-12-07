import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { useEffect, useState } from "react";

interface SelectionToolbarProps {
  editor: Editor;
}

export function SelectionToolbar({ editor }: SelectionToolbarProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const sync = () => {
      if (!editor.isEditable) {
        setVisible(false);
        return;
      }
      const { selection } = editor.state;
      const isTextSelection = !(selection instanceof NodeSelection);
      if (!selection.empty && isTextSelection && !editor.isActive("codeBlock")) {
        setVisible(true);
      } else {
        setVisible(false);
      }
    };

    const onDomSelectionChange = () => {
      if (!editor.isEditable) {
        setVisible(false);
        return;
      }
      const domSel = window.getSelection();
      if (
        domSel &&
        !domSel.isCollapsed &&
        domSel.rangeCount > 0 &&
        editor.view.dom.contains(domSel.anchorNode) &&
        !editor.isActive("codeBlock")
      ) {
        setVisible(true);
        return;
      }
      sync();
    };

    editor.on("selectionUpdate", sync);
    editor.on("transaction", sync);
    document.addEventListener("selectionchange", onDomSelectionChange);
    return () => {
      editor.off("selectionUpdate", sync);
      editor.off("transaction", sync);
      document.removeEventListener("selectionchange", onDomSelectionChange);
    };
  }, [editor]);

  if (!visible) return null;

  const btnClass = (active: boolean) =>
    `rounded px-2 py-1 text-xs font-medium transition-colors border ${
      active
        ? "border-stone-900 bg-stone-900 text-white"
        : "border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
    }`;

  return (
    <div
      role="toolbar"
      aria-label="Selection formatting toolbar"
      className="absolute left-4 top-2 z-30 inline-flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1 shadow-md"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface, #fffdf8)",
      }}
    >
      <button
        type="button"
        aria-label="Selection Bold"
        onMouseDown={(e) => {
          e.preventDefault();
          editor.chain().focus().toggleBold().run();
        }}
        className={`${btnClass(editor.isActive("bold"))} font-bold`}
      >
        B
      </button>
      <button
        type="button"
        aria-label="Selection Italic"
        onMouseDown={(e) => {
          e.preventDefault();
          editor.chain().focus().toggleItalic().run();
        }}
        className={`${btnClass(editor.isActive("italic"))} italic`}
      >
        I
      </button>
      <button
        type="button"
        aria-label="Selection Strike"
        onMouseDown={(e) => {
          e.preventDefault();
          editor.chain().focus().toggleStrike().run();
        }}
        className={`${btnClass(editor.isActive("strike"))} line-through`}
      >
        S
      </button>
      <button
        type="button"
        aria-label="Selection Code"
        onMouseDown={(e) => {
          e.preventDefault();
          editor.chain().focus().toggleCode().run();
        }}
        className={`${btnClass(editor.isActive("code"))} font-mono`}
      >
        {"</>"}
      </button>
      <button
        type="button"
        aria-label="Selection Inline Math"
        onMouseDown={(e) => {
          e.preventDefault();
          const { from, to } = editor.state.selection;
          const selected = editor.state.doc.textBetween(from, to, " ");
          editor.chain().focus().insertInlineMath(selected || "x^2").run();
        }}
        className={btnClass(false)}
      >
        $x$
      </button>
    </div>
  );
}
