import { useCallback, useEffect, useState } from "react";
import { AppearanceStudio } from "./components/AppearanceStudio";
import { NotesView } from "./components/NotesView";
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE,
  isDarkTheme,
  loadAppearanceFromStorage,
  saveAppearanceToStorage,
  type AppearanceProfile,
} from "./lib/appearance";

interface Member {
  id: string;
  username: string;
  role: "admin" | "member";
}

export function resolveCoreOrigin(loc: Pick<Location, "protocol" | "hostname" | "port">): string {
  const host = loc.hostname.trim();
  if (!host || !host.includes(".") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return "";
  }
  const rest = host.slice(host.indexOf(".") + 1);
  if (!rest) {
    return "";
  }
  const port = loc.port ? `:${loc.port}` : "";
  return `${loc.protocol}//ollin.${rest}${port}`;
}

export function App() {
  const [me, setMe] = useState<Member | null>(null);
  const [householdCount, setHouseholdCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [appearance, setAppearance] = useState<AppearanceProfile>(() => {
    const initial = loadAppearanceFromStorage() ?? DEFAULT_APPEARANCE;
    applyAppearanceToDocument(initial);
    return initial;
  });
  const [studioOpen, setStudioOpen] = useState(false);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [appearanceError, setAppearanceError] = useState<string | null>(null);

  const syncAppearance = useCallback((next: AppearanceProfile) => {
    setAppearance(next);
    applyAppearanceToDocument(next);
    saveAppearanceToStorage(next);
  }, []);

  const coreOrigin = typeof window !== "undefined" ? resolveCoreOrigin(window.location) : "";

  useEffect(() => {
    if (!coreOrigin) return;
    if (document.querySelector('script[data-ollin-launcher="true"]')) return;
    const script = document.createElement("script");
    script.src = `${coreOrigin}/launcher.js`;
    script.defer = true;
    script.dataset.ollinLauncher = "true";
    document.head.appendChild(script);
  }, [coreOrigin]);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const meRes = await fetch("/api/me", {
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (!meRes.ok) {
          throw new Error("Authentication required via Ollin Core");
        }
        const meData = (await meRes.json()) as { member: Member };
        setMe(meData.member);

        const [membersRes, appearanceRes] = await Promise.all([
          fetch("/api/members", {
            credentials: "same-origin",
            signal: controller.signal,
          }),
          fetch("/api/appearance", {
            credentials: "same-origin",
            signal: controller.signal,
          }).catch(() => null),
        ]);

        if (membersRes.ok) {
          const membersData = (await membersRes.json()) as { members: Member[] };
          setHouseholdCount(membersData.members?.length ?? null);
        }

        if (appearanceRes && appearanceRes.ok) {
          const appData = (await appearanceRes.json()) as { appearance?: AppearanceProfile };
          if (appData.appearance) {
            syncAppearance(appData.appearance);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load identity");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, []);

  const handleAppearanceChange = useCallback(async (next: AppearanceProfile) => {
    syncAppearance(next);
    setAppearanceError(null);
    setSavingAppearance(true);
    try {
      const res = await fetch("/api/appearance", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme_id: next.theme_id,
          custom_tokens: next.custom_tokens,
          paper_texture: next.paper_texture,
          corner_radius: next.corner_radius,
          font_pairing: next.font_pairing,
          font_size_px: next.font_size_px,
          line_height: next.line_height,
          page_width: next.page_width,
          workspace_layout: next.workspace_layout,
          layout_state: next.layout_state,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "Failed to save appearance");
      }
      const data = (await res.json()) as { appearance?: AppearanceProfile };
      if (data.appearance) {
        syncAppearance(data.appearance);
      }
    } catch (err) {
      setAppearanceError(err instanceof Error ? err.message : "Failed to save appearance");
    } finally {
      setSavingAppearance(false);
    }
  }, [syncAppearance]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: "var(--ollin-ink-muted)" }}>
        Loading Ollin Notes…
      </div>
    );
  }

  if (error || !me) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div
          className="max-w-md w-full border rounded-xl p-6 text-center space-y-2"
          style={{
            backgroundColor: "var(--ollin-surface)",
            borderColor: "var(--ollin-border)",
            color: "var(--ollin-ink)",
          }}
        >
          <h1 className="text-lg font-semibold">Ollin Notes</h1>
          <p className="text-sm text-rose-700">{error ?? "Unable to verify Member identity."}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen"
      style={{
        backgroundColor: "var(--ollin-canvas)",
        color: "var(--ollin-ink)",
      }}
    >
      <header
        className="border-b"
        style={{
          backgroundColor: "var(--ollin-surface)",
          borderColor: "var(--ollin-border)",
        }}
      >
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span
              className="font-semibold tracking-tight"
              style={{ fontFamily: "var(--ollin-font-display)", color: "var(--ollin-ink)" }}
            >
              Ollin Notes
            </span>
            {householdCount !== null && (
              <span
                className="text-xs px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: "var(--ollin-surface-muted)",
                  color: "var(--ollin-ink-muted)",
                }}
              >
                {householdCount} Household {householdCount === 1 ? "Member" : "Members"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-sm" style={{ color: "var(--ollin-ink-muted)" }}>
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              aria-label="Appearance"
              className="rounded-lg border px-2.5 py-1 text-xs font-medium hover:opacity-80"
              style={{
                borderColor: "var(--ollin-border)",
                backgroundColor: "var(--ollin-surface-muted)",
                color: "var(--ollin-ink)",
              }}
            >
              Appearance
            </button>
            <span className="font-medium" style={{ color: "var(--ollin-ink)" }}>
              {me.username}
            </span>
            <span
              className="text-xs px-2 py-0.5 rounded capitalize"
              style={{
                backgroundColor: "var(--ollin-surface-muted)",
                color: "var(--ollin-ink-muted)",
              }}
            >
              {me.role}
            </span>
            <ollin-app-launcher
              theme={isDarkTheme(appearance.theme_id) ? "dark" : "light"}
              core-url={coreOrigin || undefined}
            />
          </div>
        </div>
      </header>
      <main className="ollin-workspace-main mx-auto px-4 py-6 pb-20 md:pb-6">
        <NotesView
          currentMemberId={me.id}
          currentMemberRole={me.role}
          appearance={appearance}
          onAppearanceChange={handleAppearanceChange}
        />
      </main>
      <AppearanceStudio
        open={studioOpen}
        profile={appearance}
        saving={savingAppearance}
        error={appearanceError}
        onChange={handleAppearanceChange}
        onClose={() => setStudioOpen(false)}
      />
    </div>
  );
}

export default App;
