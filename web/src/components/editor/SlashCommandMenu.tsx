import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useState } from "react";

export interface SlashCommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  action: (editor: Editor, range: { from: number; to: number }) => void;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: "heading-1",
    label: "Heading 1",
    description: "Large section heading",
    keywords: ["h1", "heading", "title"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run(),
  },
  {
    id: "heading-2",
    label: "Heading 2",
    description: "Medium section heading",
    keywords: ["h2", "heading", "subtitle"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run(),
  },
  {
    id: "heading-3",
    label: "Heading 3",
    description: "Small section heading",
    keywords: ["h3", "heading"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run(),
  },
  {
    id: "bullet-list",
    label: "Bullet List",
    description: "Unordered list of items",
    keywords: ["ul", "bullet", "list"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: "ordered-list",
    label: "Ordered List",
    description: "Numbered list of items",
    keywords: ["ol", "numbered", "list"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    id: "task-list",
    label: "Checklist",
    description: "To-do list with checkboxes",
    keywords: ["todo", "task", "checklist"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    id: "callout-info",
    label: "Info Callout",
    description: "Highlighted informational note",
    keywords: ["callout", "info", "note"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setCallout({ variant: "info" }).run(),
  },
  {
    id: "callout-warning",
    label: "Warning Callout",
    description: "Highlighted caution or alert",
    keywords: ["callout", "warning", "alert"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setCallout({ variant: "warning" }).run(),
  },
  {
    id: "callout-tip",
    label: "Tip Callout",
    description: "Helpful tip or best practice",
    keywords: ["callout", "tip", "hint"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setCallout({ variant: "tip" }).run(),
  },
  {
    id: "callout-quote",
    label: "Quote Callout",
    description: "Styled quotation callout",
    keywords: ["callout", "quote"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setCallout({ variant: "quote" }).run(),
  },
  {
    id: "toggle",
    label: "Collapsible Toggle",
    description: "Expandable section for details",
    keywords: ["toggle", "collapse", "accordion", "details"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertToggle({ title: "Toggle", open: true }).run(),
  },
  {
    id: "table",
    label: "Table",
    description: "Insert a 3×3 table",
    keywords: ["table", "grid", "rows"],
    action: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    id: "bookmark",
    label: "Bookmark Card",
    description: "Rich link preview card",
    keywords: ["bookmark", "link", "card", "url"],
    action: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertBookmark({ url: "https://example.com", title: "Bookmark" })
        .run(),
  },
  {
    id: "toc",
    label: "Table of Contents",
    description: "Auto-generated heading outline",
    keywords: ["toc", "contents", "outline"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertTableOfContents().run(),
  },
  {
    id: "code-block",
    label: "Code Block",
    description: "Syntax-highlighted code snippet",
    keywords: ["code", "snippet", "pre"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: "math-block",
    label: "Math Block (LaTeX)",
    description: "Display equation rendered with KaTeX",
    keywords: ["math", "latex", "equation", "katex"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertBlockMath().run(),
  },
  {
    id: "mermaid",
    label: "Mermaid Diagram",
    description: "Flowchart, sequence, or state diagram",
    keywords: ["mermaid", "diagram", "chart", "graph"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertMermaid().run(),
  },
  {
    id: "divider",
    label: "Divider",
    description: "Horizontal rule separator",
    keywords: ["hr", "divider", "line"],
    action: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
];

interface SlashMatch {
  query: string;
  range: { from: number; to: number };
}

function detectSlashMatch(editor: Editor): SlashMatch | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  if (editor.isActive("codeBlock")) return null;

  const { $from } = selection;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const match = /(?:^|\s)\/([a-zA-Z0-9_-]*)$/.exec(textBefore);
  if (!match) return null;

  const query = match[1] ?? "";
  const slashIndex = textBefore.lastIndexOf(`/${query}`);
  const blockStart = $from.start();
  return {
    query,
    range: {
      from: blockStart + slashIndex,
      to: $from.pos,
    },
  };
}

interface SlashCommandMenuProps {
  editor: Editor;
  onPickAttachment?: () => void;
  onStartVoiceMemo?: () => void;
}

export function SlashCommandMenu({
  editor,
  onPickAttachment,
  onStartVoiceMemo,
}: SlashCommandMenuProps) {
  const [match, setMatch] = useState<SlashMatch | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissedAtPos, setDismissedAtPos] = useState<number | null>(null);

  useEffect(() => {
    const sync = () => {
      const next = detectSlashMatch(editor);
      if (!next) {
        setMatch(null);
        setDismissedAtPos(null);
        return;
      }
      if (dismissedAtPos !== null && next.range.from === dismissedAtPos) {
        setMatch(null);
        return;
      }
      setMatch(next);
      setSelectedIndex(0);
    };

    editor.on("update", sync);
    editor.on("selectionUpdate", sync);
    return () => {
      editor.off("update", sync);
      editor.off("selectionUpdate", sync);
    };
  }, [editor, dismissedAtPos]);

  const filtered = useMemo(() => {
    const allCommands: SlashCommandItem[] = [...SLASH_COMMANDS];
    if (onPickAttachment) {
      allCommands.push({
        id: "media-attachment",
        label: "Media Attachment (Image / PDF / Video)",
        description: "Upload an image, PDF, or video from disk",
        keywords: ["image", "pdf", "video", "file", "upload", "attachment", "media"],
        action: (ed, range) => {
          ed.chain().focus().deleteRange(range).run();
          onPickAttachment();
        },
      });
    }
    if (onStartVoiceMemo) {
      allCommands.push({
        id: "voice-memo",
        label: "Voice Memo",
        description: "Record and embed an audio voice memo",
        keywords: ["audio", "voice", "memo", "record", "mic"],
        action: (ed, range) => {
          ed.chain().focus().deleteRange(range).run();
          onStartVoiceMemo();
        },
      });
    }
    if (!match) return [];
    const q = match.query.trim().toLowerCase();
    if (!q) return allCommands;
    return allCommands.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q)),
    );
  }, [match, onPickAttachment, onStartVoiceMemo]);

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
      if (filtered.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % filtered.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = filtered[selectedIndex];
        if (item) {
          item.action(editor, match.range);
          setMatch(null);
        }
      }
    };
    dom.addEventListener("keydown", onKeyDown, true);
    return () => dom.removeEventListener("keydown", onKeyDown, true);
  }, [editor, match, filtered, selectedIndex]);

  if (!match || !editor.isEditable) return null;

  return (
    <div
      role="listbox"
      aria-label="Slash commands"
      className="absolute left-4 z-30 mt-1 max-h-64 w-72 overflow-y-auto rounded-xl border p-1.5 shadow-lg"
      style={{
        borderColor: "var(--ollin-border, #e4dccb)",
        backgroundColor: "var(--ollin-surface, #fffdf8)",
        color: "var(--ollin-ink, #231f1b)",
      }}
    >
      {filtered.length === 0 ? (
        <div
          className="px-3 py-2 text-xs"
          style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
        >
          No matching blocks
        </div>
      ) : (
        filtered.map((item, idx) => {
          const active = idx === selectedIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={active}
              onMouseDown={(e) => {
                e.preventDefault();
                item.action(editor, match.range);
                setMatch(null);
              }}
              className="flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
              style={{
                backgroundColor: active
                  ? "var(--ollin-surface-muted, #f2ece0)"
                  : "transparent",
              }}
            >
              <span className="font-semibold">{item.label}</span>
              <span
                className="text-[11px]"
                style={{ color: "var(--ollin-ink-muted, #6c645b)" }}
              >
                {item.description}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}
