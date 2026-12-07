import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "tiptap-markdown";
import "katex/dist/katex.min.css";
import { useEffect, useRef, useState } from "react";
import {
  attachmentUrl,
  classifyMimeType,
  uploadAttachment,
} from "../lib/attachments";
import { BookmarkExtension } from "./editor/BookmarkExtension";
import { CalloutExtension } from "./editor/CalloutExtension";
import { CodeBlockExtension } from "./editor/CodeBlockExtension";
import { BlockMathExtension, InlineMathExtension } from "./editor/MathExtensions";
import { MediaExtension } from "./editor/MediaExtension";
import { MermaidExtension } from "./editor/MermaidExtension";
import { TableOfContentsExtension } from "./editor/TableOfContentsExtension";
import { ToggleExtension } from "./editor/ToggleExtension";
import { SelectionToolbar } from "./editor/SelectionToolbar";
import { SlashCommandMenu } from "./editor/SlashCommandMenu";
import { WikiLinkExtension } from "./editor/WikiLinkExtension";
import { WikiLinkMenu, type WikiLinkCandidate } from "./editor/WikiLinkMenu";

interface NoteEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  readOnly?: boolean;
  noteId?: string;
  availableNotes?: WikiLinkCandidate[];
  onNavigateWikiLink?: (targetTitle: string) => void;
}

interface MarkdownStorage {
  markdown?: {
    getMarkdown: () => string;
  };
}

function getEditorMarkdown(editor: Editor): string {
  const storage = editor.storage as unknown as MarkdownStorage;
  return storage.markdown?.getMarkdown() ?? "";
}

export function NoteEditor({
  value,
  onChange,
  readOnly = false,
  noteId,
  availableNotes = [],
  onNavigateWikiLink,
}: NoteEditorProps) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const editor = useEditor({
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        link: { openOnClick: false, autolink: true },
      }),
      CodeBlockExtension,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({
        table: { resizable: false },
      }),
      CalloutExtension,
      ToggleExtension,
      BookmarkExtension,
      TableOfContentsExtension,
      InlineMathExtension,
      BlockMathExtension,
      MediaExtension,
      MermaidExtension,
      WikiLinkExtension,
      Markdown.configure({
        html: false,
        tightLists: true,
        bulletListMarker: "-",
      }),
    ],
    content: value,
    onUpdate({ editor: updated }) {
      onChange(getEditorMarkdown(updated));
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== !readOnly) {
      editor.setEditable(!readOnly);
    }
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor) return;
    const current = getEditorMarkdown(editor);
    if (current !== value) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
  }, [editor, value]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function uploadAndInsertFiles(files: FileList | File[]) {
    if (!editor || !noteId || readOnly) return;
    const list = Array.from(files);
    if (list.length === 0) return;

    setUploading(true);
    setMediaError(null);
    try {
      for (const file of list) {
        const att = await uploadAttachment(noteId, file, file.name);
        const kind = classifyMimeType(att.mime_type, att.filename);
        editor
          .chain()
          .focus()
          .insertMediaAttachment({
            kind,
            url: attachmentUrl(att.id),
            filename: att.filename,
            mimeType: att.mime_type,
          })
          .run();
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function startVoiceMemo() {
    if (!editor || !noteId || readOnly || recording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMediaError("Voice Memo recording is not supported in this browser");
      return;
    }

    setMediaError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || "audio/webm";
        const ext = mimeType.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);

        if (blob.size === 0 || !editor || !noteId) return;
        setUploading(true);
        void uploadAttachment(noteId, blob, `voice-memo.${ext}`)
          .then((att) => {
            editor
              .chain()
              .focus()
              .insertMediaAttachment({
                kind: "audio",
                url: attachmentUrl(att.id),
                filename: att.filename,
                mimeType: att.mime_type,
              })
              .run();
          })
          .catch((err) => {
            setMediaError(err instanceof Error ? err.message : "Voice Memo upload failed");
          })
          .finally(() => {
            setUploading(false);
          });
      };

      recorder.start();
      setRecording(true);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : "Microphone access denied");
    }
  }

  function stopVoiceMemo() {
    if (!recorderRef.current || !recording) return;
    recorderRef.current.stop();
  }

  function cancelVoiceMemo() {
    if (recorderRef.current && recording) {
      recorderRef.current.ondataavailable = null;
      recorderRef.current.onstop = null;
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors when cancelling
      }
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setRecording(false);
  }

  if (!editor) {
    return (
      <div className="min-h-64 rounded-lg border border-stone-300 bg-white p-4 text-sm text-stone-500">
        Loading editor…
      </div>
    );
  }

  function applyLink() {
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (trimmed === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run();
    }
    setLinkOpen(false);
    setLinkUrl("");
  }

  const btnBase =
    "rounded px-2 py-1 text-xs font-medium transition-colors border";
  const btnInactive =
    "border-stone-200 bg-white text-stone-700 hover:bg-stone-100";
  const btnActive =
    "border-stone-900 bg-stone-900 text-white";

  const formattingButtons: Array<{
    label: string;
    display: string;
    active: boolean;
    extraClass?: string;
    separatorBefore?: boolean;
    onClick: () => void;
  }> = [
    {
      label: "Bold",
      display: "B",
      extraClass: "font-bold",
      active: editor.isActive("bold"),
      onClick: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: "Italic",
      display: "I",
      extraClass: "italic",
      active: editor.isActive("italic"),
      onClick: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: "Heading 1",
      display: "H1",
      separatorBefore: true,
      active: editor.isActive("heading", { level: 1 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      label: "Heading 2",
      display: "H2",
      active: editor.isActive("heading", { level: 2 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: "Heading 3",
      display: "H3",
      active: editor.isActive("heading", { level: 3 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      label: "Bullet list",
      display: "• List",
      separatorBefore: true,
      active: editor.isActive("bulletList"),
      onClick: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Ordered list",
      display: "1. List",
      active: editor.isActive("orderedList"),
      onClick: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Checklist",
      display: "☑ Checklist",
      active: editor.isActive("taskList"),
      onClick: () => editor.chain().focus().toggleTaskList().run(),
    },
  ];

  return (
    <div className="rounded-xl border border-stone-300 bg-white">
      {!readOnly && (
        <div
          role="toolbar"
          aria-label="Formatting toolbar"
          className="flex flex-wrap items-center gap-1.5 border-b border-stone-200 bg-stone-50 px-3 py-2 rounded-t-xl"
        >
        {formattingButtons.map((btn) => (
          <span key={btn.label} className="contents">
            {btn.separatorBefore && (
              <span className="mx-1 h-4 w-px bg-stone-300" aria-hidden="true" />
            )}
            <button
              type="button"
              aria-label={btn.label}
              onClick={btn.onClick}
              className={`${btnBase} ${btn.extraClass ?? ""} ${btn.active ? btnActive : btnInactive}`}
            >
              {btn.display}
            </button>
          </span>
        ))}

        <span className="mx-1 h-4 w-px bg-stone-300" aria-hidden="true" />

        <button
          type="button"
          aria-label="Link"
          onClick={() => {
            const existing = editor.getAttributes("link").href as string | undefined;
            setLinkUrl(existing ?? "");
            setLinkOpen((prev) => !prev);
          }}
          className={`${btnBase} ${editor.isActive("link") || linkOpen ? btnActive : btnInactive}`}
        >
          Link
        </button>

        {noteId && (
          <>
            <span className="mx-1 h-4 w-px bg-stone-300" aria-hidden="true" />
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Upload attachment"
              accept="image/*,application/pdf,video/*,audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void uploadAndInsertFiles(e.target.files);
                }
                e.target.value = "";
              }}
            />
            <button
              type="button"
              aria-label="Attach media"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className={`${btnBase} ${btnInactive} disabled:opacity-50`}
            >
              {uploading ? "Uploading…" : "Attach"}
            </button>
            {recording ? (
              <>
                <button
                  type="button"
                  aria-label="Stop & Save"
                  onClick={stopVoiceMemo}
                  className="rounded border border-red-700 bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700"
                >
                  Stop &amp; Save
                </button>
                <button
                  type="button"
                  aria-label="Cancel Voice Memo"
                  onClick={cancelVoiceMemo}
                  className={`${btnBase} ${btnInactive}`}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label="Voice Memo"
                disabled={uploading}
                onClick={() => void startVoiceMemo()}
                className={`${btnBase} ${btnInactive} disabled:opacity-50`}
              >
                Voice Memo
              </button>
            )}
          </>
        )}
        </div>
      )}

      {mediaError && (
        <div
          role="alert"
          className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700"
        >
          {mediaError}
        </div>
      )}

      {!readOnly && linkOpen && (
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-stone-50 px-3 py-2">
          <input
            type="url"
            aria-label="Link URL"
            placeholder="https://example.com"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            className="min-w-56 flex-1 rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs text-stone-900 focus:border-stone-900 focus:outline-none"
          />
          <button
            type="button"
            onClick={applyLink}
            className="rounded-md bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-800"
          >
            Apply link
          </button>
          <button
            type="button"
            onClick={() => {
              setLinkOpen(false);
              setLinkUrl("");
            }}
            className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
          >
            Cancel
          </button>
        </div>
      )}

      <div
        data-editor-dropzone
        onClick={(e) => {
          const targetEl = (e.target as HTMLElement | null)?.closest("[data-wiki-link]");
          const linkTarget = targetEl?.getAttribute("data-wiki-link");
          if (linkTarget && onNavigateWikiLink) {
            e.preventDefault();
            onNavigateWikiLink(linkTarget);
          }
        }}
        onDragOver={(e) => {
          if (readOnly || !noteId) return;
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          if (readOnly || !noteId) return;
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer?.files?.length) {
            void uploadAndInsertFiles(e.dataTransfer.files);
          }
        }}
        className={`relative px-4 py-3 ${dragActive ? "ring-2 ring-inset ring-stone-500 bg-stone-50" : ""}`}
      >
        {!readOnly && <SelectionToolbar editor={editor} />}
        <EditorContent
          editor={editor}
          className="tiptap-wrapper min-h-64 text-sm text-stone-900"
        />
        {!readOnly && (
          <SlashCommandMenu
            editor={editor}
            onPickAttachment={noteId ? () => fileInputRef.current?.click() : undefined}
            onStartVoiceMemo={noteId ? () => void startVoiceMemo() : undefined}
          />
        )}
        {!readOnly && <WikiLinkMenu editor={editor} notes={availableNotes} />}
      </div>
    </div>
  );
}
