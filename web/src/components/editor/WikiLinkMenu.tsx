import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useState } from "react";

export interface WikiLinkCandidate {
  id: string;
  title: string;
  space?: string;
}

interface WikiLinkMenuProps {
  editor: Editor;
  notes: WikiLinkCandidate[];
}

interface WikiLinkMatch {
  query: string;
  range: { from: number; to: number };
}

function findWikiLinkMatch(editor: Editor): WikiLinkMatch | null {
  const { state } = editor;
  const { selection } = state;
  if (!selection.empty) return null;

  const { $from } = selection;
  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    "\ufffc",
  );
  const match = /\[\[([^\[\]\n]*)$/.exec(textBefore);
  if (!match) return null;

  const from = $from.pos - match[0].length;
  return {
    query: match[1],
    range: { from, to: $from.pos },
  };
}

export function WikiLinkMenu({ editor, notes }: WikiLinkMenuProps) {
  const [match, setMatch] = useState<WikiLinkMatch | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissedAtPos, setDismissedAtPos] = useState<number | null>(null);

  useEffect(() => {
    const update = () => {
      if (!editor.isEditable) {
        setMatch(null);
        return;
      }
      const next = findWikiLinkMatch(editor);
      if (next && next.range.from === dismissedAtPos) {
        setMatch(null);
        return;
      }
      if (!next) {
        setDismissedAtPos(null);
      }
      setMatch(next);
      setSelectedIndex(0);
    };

    update();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor, dismissedAtPos]);

  const options = useMemo(() => {
    if (!match) return [];
    const q = match.query.trim().toLowerCase();
    const matched = notes
      .filter((n) => !q || n.title.toLowerCase().includes(q))
      .slice(0, 8)
      .map((n) => ({ id: n.id, title: n.title, isCreate: false }));

    const exact = notes.some((n) => n.title.toLowerCase() === q);
    if (q && !exact) {
      matched.push({
        id: `__create__:${match.query.trim()}`,
        title: match.query.trim(),
        isCreate: true,
      });
    }
    return matched;
  }, [match, notes]);

  function selectOption(targetTitle: string) {
    if (!match) return;
    editor
      .chain()
      .focus()
      .deleteRange(match.range)
      .insertWikiLink(targetTitle)
      .run();
    setMatch(null);
  }

  useEffect(() => {
    if (!match) return;
    const dom = editor.view.dom;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedAtPos(match.range.from);
        setMatch(null);
        return;
      }
      if (options.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % options.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + options.length) % options.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const opt = options[selectedIndex];
        if (opt) {
          selectOption(opt.title);
        }
      }
    };
    dom.addEventListener("keydown", onKeyDown, true);
    return () => dom.removeEventListener("keydown", onKeyDown, true);
  }, [editor, match, options, selectedIndex]);

  if (!match || !editor.isEditable) return null;

  return (
    <div
      role="listbox"
      aria-label="Wiki-link suggestions"
      className="absolute left-4 z-30 mt-1 max-h-60 w-72 overflow-y-auto rounded-xl border p-1.5 shadow-lg"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface, #fffdf8)",
        color: "var(--ollin-ink, #231f1b)",
      }}
    >
      {options.length === 0 ? (
        <div
          className="px-3 py-2 text-xs"
          style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
        >
          Type a note title to link…
        </div>
      ) : (
        options.map((opt, idx) => {
          const active = idx === selectedIndex;
          return (
            <button
              key={opt.id}
              type="button"
              role="option"
              aria-selected={active}
              onMouseDown={(e) => {
                e.preventDefault();
                selectOption(opt.title);
              }}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
              style={{
                backgroundColor: active
                  ? "var(--ollin-surface-muted, #f2ece0)"
                  : "transparent",
              }}
            >
              <span className="truncate font-medium">
                {opt.isCreate ? `Create "[[${opt.title}]]"` : opt.title}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}
