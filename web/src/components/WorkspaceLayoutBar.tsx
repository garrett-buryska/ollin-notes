import { getWorkspaceLayoutMeta, WORKSPACE_LAYOUTS, type WorkspaceLayout } from "../lib/appearance";

interface WorkspaceLayoutBarProps {
  layout: WorkspaceLayout;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  onSelectLayout: (layout: WorkspaceLayout) => void;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
}

export function WorkspaceLayoutBar({
  layout,
  sidebarCollapsed,
  inspectorOpen,
  onSelectLayout,
  onToggleSidebar,
  onToggleInspector,
}: WorkspaceLayoutBarProps) {
  const layoutMeta = getWorkspaceLayoutMeta(layout);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label="Workspace layout"
        className="inline-flex items-center rounded-lg border p-0.5"
        style={{
          borderColor: "var(--ollin-border)",
          backgroundColor: "var(--ollin-surface)",
        }}
      >
        {WORKSPACE_LAYOUTS.map((item) => {
          const active = layout === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              title={`${item.label} (Alt+${item.shortcut})`}
              onClick={() => onSelectLayout(item.id)}
              className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
              style={{
                backgroundColor: active ? "var(--ollin-accent)" : "transparent",
                color: active ? "var(--ollin-accent-ink)" : "var(--ollin-ink-muted)",
              }}
            >
              {item.shortLabel}
            </button>
          );
        })}
      </div>

      {layoutMeta.supportsSidebar && (
        <button
          type="button"
          aria-pressed={!sidebarCollapsed}
          aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
          onClick={onToggleSidebar}
          className="hidden md:inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
          style={{
            borderColor: "var(--ollin-border)",
            backgroundColor: "var(--ollin-surface)",
            color: "var(--ollin-ink)",
          }}
        >
          {sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar"}
        </button>
      )}

      {layoutMeta.supportsInspector && (
        <button
          type="button"
          aria-pressed={inspectorOpen}
          aria-label={inspectorOpen ? "Hide inspector" : "Show inspector"}
          onClick={onToggleInspector}
          className="hidden lg:inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
          style={{
            borderColor: "var(--ollin-border)",
            backgroundColor: "var(--ollin-surface)",
            color: "var(--ollin-ink)",
          }}
        >
          {inspectorOpen ? "Hide Inspector" : "Show Inspector"}
        </button>
      )}
    </div>
  );
}
