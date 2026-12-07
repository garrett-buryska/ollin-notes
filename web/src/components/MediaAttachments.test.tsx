import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NoteEditor } from "./NoteEditor";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NoteEditor media attachments and voice memos", () => {
  it("renders inline image, PDF, video, and audio voice memo blocks from Markdown and deletes attachments", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ deleted: true, id: "att-img" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const markdown = [
      ":::media[image|diagram.png|image/png](/api/attachments/att-img)",
      "",
      ":::media[pdf|manual.pdf|application/pdf](/api/attachments/att-pdf)",
      "",
      ":::media[video|demo.mp4|video/mp4](/api/attachments/att-vid)",
      "",
      ":::media[audio|voice-memo.webm|audio/webm](/api/attachments/att-aud)",
    ].join("\n");

    const onChange = vi.fn();
    render(<NoteEditor value={markdown} onChange={onChange} noteId="note-1" />);

    const img = await screen.findByRole("img", { name: "diagram.png" });
    expect(img).toHaveAttribute("src", "/api/attachments/att-img");

    const pdfFrame = screen.getByTitle("manual.pdf");
    expect(pdfFrame).toHaveAttribute("src", "/api/attachments/att-pdf");

    const videoEl = document.querySelector('video[src="/api/attachments/att-vid"]');
    expect(videoEl).not.toBeNull();
    expect(videoEl).toHaveAttribute("controls");

    const audioEl = document.querySelector('audio[src="/api/attachments/att-aud"]');
    expect(audioEl).not.toBeNull();
    expect(audioEl).toHaveAttribute("controls");
    expect(screen.getAllByText(/voice memo/i).length).toBeGreaterThanOrEqual(2);

    // Remove the image attachment block
    const removeButtons = screen.getAllByRole("button", { name: /remove attachment/i });
    await userEvent.click(removeButtons[0]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/attachments/att-img",
        expect.objectContaining({ method: "DELETE" }),
      );
    });
    expect(screen.queryByRole("img", { name: "diagram.png" })).not.toBeInTheDocument();
  });

  it("uploads files via file picker and drag-and-drop and embeds them inline", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            attachment: {
              id: "att-upload-1",
              note_id: "note-1",
              owner_id: "u1",
              filename: "photo.png",
              mime_type: "image/png",
              byte_size: 4,
              created_at: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            attachment: {
              id: "att-drop-2",
              note_id: "note-1",
              owner_id: "u1",
              filename: "guide.pdf",
              mime_type: "application/pdf",
              byte_size: 4,
              created_at: "2026-12-06T00:00:00Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const onChange = vi.fn();
    render(<NoteEditor value="" onChange={onChange} noteId="note-1" />);

    // File picker upload
    const fileInput = screen.getByLabelText(/upload attachment/i);
    const imgFile = new File(["data"], "photo.png", { type: "image/png" });
    await userEvent.upload(fileInput, imgFile);

    const img = await screen.findByRole("img", { name: "photo.png" });
    expect(img).toHaveAttribute("src", "/api/attachments/att-upload-1");

    // Drag-and-drop upload
    const editorSurface = screen.getByRole("textbox").closest("[data-editor-dropzone]");
    expect(editorSurface).not.toBeNull();
    const pdfFile = new File(["%PDF"], "guide.pdf", { type: "application/pdf" });
    fireEvent.drop(editorSurface!, {
      dataTransfer: { files: [pdfFile] },
    });

    const frame = await screen.findByTitle("guide.pdf");
    expect(frame).toHaveAttribute("src", "/api/attachments/att-drop-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("records a Voice Memo in-browser, uploads it, and embeds an audio player block", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          attachment: {
            id: "att-voice-1",
            note_id: "note-1",
            owner_id: "u1",
            filename: "voice-memo.webm",
            mime_type: "audio/webm",
            byte_size: 12,
            created_at: "2026-12-06T00:00:00Z",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    class FakeMediaRecorder {
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        this.ondataavailable?.({
          data: new Blob(["voice-bytes"], { type: "audio/webm" }),
        });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    const onChange = vi.fn();
    render(<NoteEditor value="" onChange={onChange} noteId="note-1" />);

    await userEvent.click(screen.getByRole("button", { name: /voice memo/i }));
    const stopBtn = await screen.findByRole("button", { name: /stop & save/i });
    await userEvent.click(stopBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/attachments",
        expect.objectContaining({ method: "POST" }),
      );
    });
    const audioEl = await waitFor(() => {
      const el = document.querySelector('audio[src="/api/attachments/att-voice-1"]');
      if (!el) throw new Error("audio element not rendered yet");
      return el;
    });
    expect(audioEl).toHaveAttribute("controls");
    expect(stopTrack).toHaveBeenCalled();
  });
});
