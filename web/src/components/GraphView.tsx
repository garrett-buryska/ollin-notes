import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { useCallback, useEffect, useRef, useState } from "react";

import type { NoteKind, NoteSpace, NoteVisibility } from "./NotesView";

export interface GraphNodeData extends SimulationNodeDatum {
  id: string;
  title: string;
  kind: NoteKind;
  space: NoteSpace;
  visibility: NoteVisibility;
  tags: string[];
  link_count: number;
}

export interface GraphEdgeData extends SimulationLinkDatum<GraphNodeData> {
  source: string | GraphNodeData;
  target: string | GraphNodeData;
}

interface GraphViewProps {
  activeNoteId?: string | null;
  availableTags: string[];
  onSelectNote: (noteId: string) => void;
  onClose: () => void;
}

function readThemeTokens() {
  const styles =
    typeof window !== "undefined"
      ? getComputedStyle(document.documentElement)
      : null;
  const get = (name: string, fallback: string) =>
    styles?.getPropertyValue(name).trim() || fallback;

  return {
    bg: get("--ollin-bg", "#faf6ee"),
    surface: get("--ollin-surface", "#fffdf8"),
    ink: get("--ollin-ink", "#231f1b"),
    inkMuted: get("--ollin-ink-muted", "#6c645b"),
    accent: get("--ollin-accent", "#7c3aed"),
    border: get("--ollin-border", "#e4dccb"),
  };
}

export function GraphView({
  activeNoteId,
  availableTags,
  onSelectNote,
  onClose,
}: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [spaceFilter, setSpaceFilter] = useState<"" | NoteSpace>("");
  const [tagFilter, setTagFilter] = useState("");
  const [nodes, setNodes] = useState<GraphNodeData[]>([]);
  const [edges, setEdges] = useState<GraphEdgeData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const transformRef = useRef({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const simNodesRef = useRef<GraphNodeData[]>([]);
  const simEdgesRef = useRef<GraphEdgeData[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (spaceFilter) params.set("space", spaceFilter);
    if (tagFilter) params.set("tag", tagFilter);
    const qs = params.toString();
    const url = qs ? `/api/graph?${qs}` : "/api/graph";

    fetch(url, { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load graph");
        return res.json() as Promise<{
          nodes?: GraphNodeData[];
          edges?: GraphEdgeData[];
        }>;
      })
      .then((data) => {
        if (!active) return;
        setNodes(data.nodes ?? []);
        setEdges(data.edges ?? []);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load graph");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [spaceFilter, tagFilter]);

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const tokens = readThemeTokens();
    const { x: tx, y: ty, scale } = transformRef.current;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = tokens.bg;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 1.5 / scale;
    for (const edge of simEdgesRef.current) {
      const src = edge.source as GraphNodeData;
      const tgt = edge.target as GraphNodeData;
      if (src?.x == null || src?.y == null || tgt?.x == null || tgt?.y == null) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(src.x, src.y);
      ctx.lineTo(tgt.x, tgt.y);
      ctx.stroke();
    }

    ctx.font = `${Math.max(10, 12 / scale)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    for (const node of simNodesRef.current) {
      if (node.x == null || node.y == null) continue;
      const radius = 6 + Math.min(8, node.link_count * 1.5);
      const isSelected = node.id === activeNoteId;
      const isHovered = node.id === hoveredId;

      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = isSelected || isHovered ? tokens.accent : tokens.surface;
      ctx.fill();
      ctx.lineWidth = (isSelected || isHovered ? 2.5 : 1.5) / scale;
      ctx.strokeStyle = isSelected || isHovered ? tokens.ink : tokens.accent;
      ctx.stroke();

      ctx.fillStyle = isSelected || isHovered ? tokens.ink : tokens.inkMuted;
      ctx.fillText(node.title, node.x, node.y + radius + 4);
    }

    ctx.restore();
  }, [activeNoteId, hoveredId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const width = canvas?.width || 720;
    const height = canvas?.height || 440;

    const clonedNodes: GraphNodeData[] = nodes.map((n, i) => ({
      ...n,
      x: width / 2 + Math.cos(i) * 60,
      y: height / 2 + Math.sin(i) * 60,
    }));
    const clonedEdges: GraphEdgeData[] = edges.map((e) => ({
      source: typeof e.source === "string" ? e.source : e.source.id,
      target: typeof e.target === "string" ? e.target : e.target.id,
    }));

    simNodesRef.current = clonedNodes;
    simEdgesRef.current = clonedEdges;

    const simulation = forceSimulation<GraphNodeData>(clonedNodes)
      .force(
        "link",
        forceLink<GraphNodeData, GraphEdgeData>(clonedEdges)
          .id((d) => d.id)
          .distance(110),
      )
      .force("charge", forceManyBody().strength(-220))
      .force("center", forceCenter(width / 2, height / 2))
      .force("collide", forceCollide(28));

    simulation.on("tick", drawCanvas);
    drawCanvas();

    return () => {
      simulation.stop();
    };
  }, [nodes, edges, drawCanvas]);

  function findNodeAtClientPoint(clientX: number, clientY: number): GraphNodeData | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const { x: tx, y: ty, scale } = transformRef.current;
    const gx = ((clientX - rect.left) * scaleX - tx) / scale;
    const gy = ((clientY - rect.top) * scaleY - ty) / scale;

    for (const node of simNodesRef.current) {
      if (node.x == null || node.y == null) continue;
      const radius = 10 + Math.min(8, node.link_count * 1.5);
      const dx = gx - node.x;
      const dy = gy - node.y;
      if (dx * dx + dy * dy <= radius * radius) {
        return node;
      }
    }
    return null;
  }

  function adjustZoom(factor: number) {
    const prev = transformRef.current;
    const nextScale = Math.min(3, Math.max(0.35, prev.scale * factor));
    transformRef.current = { ...prev, scale: nextScale };
    drawCanvas();
  }

  function resetView() {
    transformRef.current = { x: 0, y: 0, scale: 1 };
    drawCanvas();
  }

  return (
    <section
      role="region"
      aria-label="Knowledge graph"
      className="ollin-paper-surface space-y-4 border p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold" style={{ color: "var(--ollin-ink)" }}>
            Knowledge Graph
          </h2>
          <p className="text-xs" style={{ color: "var(--ollin-ink-muted)" }}>
            Click a node to open its Note. Drag to pan, scroll to zoom.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter graph by space"
            value={spaceFilter}
            onChange={(e) => setSpaceFilter(e.target.value as "" | NoteSpace)}
            className="rounded-lg border px-2.5 py-1 text-xs"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            <option value="">All spaces</option>
            <option value="private">Private Space</option>
            <option value="household">Household Space</option>
          </select>

          <select
            aria-label="Filter graph by tag"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="rounded-lg border px-2.5 py-1 text-xs"
            style={{
              borderColor: "var(--ollin-border)",
              backgroundColor: "var(--ollin-surface)",
              color: "var(--ollin-ink)",
            }}
          >
            <option value="">All tags</option>
            {availableTags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-label="Zoom in graph"
            onClick={() => adjustZoom(1.2)}
            className="rounded-lg border px-2 py-1 text-xs font-medium"
            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out graph"
            onClick={() => adjustZoom(0.83)}
            className="rounded-lg border px-2 py-1 text-xs font-medium"
            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
          >
            −
          </button>
          <button
            type="button"
            onClick={resetView}
            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
          >
            Reset
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{ borderColor: "var(--ollin-border)", color: "var(--ollin-ink)" }}
          >
            Back to Editor
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div
        className="relative overflow-hidden rounded-xl border"
        style={{ borderColor: "var(--ollin-border)" }}
      >
        <canvas
          ref={canvasRef}
          aria-label="Knowledge graph canvas"
          width={760}
          height={440}
          className="block h-[440px] w-full cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            dragRef.current = {
              dragging: true,
              moved: false,
              startX: e.clientX,
              startY: e.clientY,
              origX: transformRef.current.x,
              origY: transformRef.current.y,
            };
          }}
          onPointerMove={(e) => {
            if (dragRef.current.dragging) {
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                dragRef.current.moved = true;
              }
              transformRef.current = {
                ...transformRef.current,
                x: dragRef.current.origX + dx,
                y: dragRef.current.origY + dy,
              };
              drawCanvas();
              return;
            }
            const hit = findNodeAtClientPoint(e.clientX, e.clientY);
            setHoveredId(hit?.id ?? null);
          }}
          onPointerUp={(e) => {
            const wasMoved = dragRef.current.moved;
            dragRef.current.dragging = false;
            if (!wasMoved) {
              const hit = findNodeAtClientPoint(e.clientX, e.clientY);
              if (hit) {
                onSelectNote(hit.id);
              }
            }
          }}
          onWheel={(e) => {
            e.preventDefault();
            adjustZoom(e.deltaY < 0 ? 1.1 : 0.9);
          }}
        />
        {loading && (
          <div
            className="absolute inset-0 flex items-center justify-center text-xs"
            style={{ color: "var(--ollin-ink-muted)" }}
          >
            Loading graph…
          </div>
        )}
      </div>

      {nodes.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {nodes.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-label={`Open note ${n.title}`}
              onClick={() => onSelectNote(n.id)}
              className="rounded-full border px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-80"
              style={{
                borderColor: "var(--ollin-border)",
                backgroundColor:
                  n.id === activeNoteId ? "var(--ollin-accent)" : "var(--ollin-surface-muted)",
                color: n.id === activeNoteId ? "var(--ollin-accent-ink)" : "var(--ollin-ink)",
              }}
            >
              {n.title}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
