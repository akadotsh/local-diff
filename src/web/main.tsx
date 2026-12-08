import * as stylex from "@stylexjs/stylex";
import { styles } from "./styles";
import React, {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { PatchDiff, Virtualizer, WorkerPoolContextProvider } from "@pierre/diffs/react";
import { activeArticle } from "./activeArticle";
import { DEFAULT_VIRTUAL_FILE_METRICS, type DiffLineAnnotation } from "@pierre/diffs";
import {
  patchFileName,
  patchLineTotals,
  reviewMessage,
  selectionContext,
  type DiffSelection,
} from "../shared/review";
import "./style.css";
import type { ExplorerHandle } from "./Explorer";
import { QuickSwitcher, type QuickCommand } from "./QuickSwitcher";
import { SelectMenu } from "./SelectMenu";
import { SidebarResize } from "./SidebarResize";
import { compactViewportQuery, resolveDensity } from "./density";

const workerPoolOptions = {
  workerFactory: () => new Worker(new URL("@pierre/diffs/worker/worker.js", import.meta.url), { type: "module" }),
  poolSize: typeof navigator !== "undefined" ? Math.max(2, Math.min(4, navigator.hardwareConcurrency || 2)) : 2,
  mainThreadMaxCharacters: 20_000,
};
const workerHighlighterOptions = {
  theme: { dark: "pierre-dark" as const, light: "pierre-light" as const },
};

const Explorer = lazy(() => import("./Explorer").then(m => ({ default: m.Explorer })));

const isTerminalHost = /local-diff-pixel|Electron/i.test(navigator.userAgent);
const isMacPlatform = !isTerminalHost && /Mac|iPhone|iPad/i.test(navigator.platform);
const fileShortcutLabel = isTerminalHost ? "⌃P" : isMacPlatform ? "⌘P" : "Ctrl+P";
const commandShortcutLabel = isTerminalHost ? "⌃⇧P" : isMacPlatform ? "⌘⇧P" : "Ctrl+Shift+P";

const token =
  document.querySelector<HTMLMetaElement>('meta[name="review-token"]')
    ?.content || "";
const authHeaders = { "x-review-token": token };
const agentIcons: Record<string, string> = {
  Codex: new URL("./assets/codex.svg", import.meta.url).href,
  Claude: new URL("./assets/claude.svg", import.meta.url).href,
  OpenCode: new URL("./assets/opencode.svg", import.meta.url).href,
};
const SCOPE_OPTIONS = [
  { value: "all", label: "All changes" },
  { value: "working", label: "Working tree" },
  { value: "staged", label: "Staged" },
] as const;
const NO_ANNOTATIONS: DiffLineAnnotation[] = [];
type Selection = {
  patch: string;
  range: DiffSelection;
  context: ReturnType<typeof selectionContext>;
};
type ThemePreference = "system" | "light" | "dark";
type ThemeMode = Exclude<ThemePreference, "system">;

function DiffInlineComposer({
  repoRoot,
  context,
  onCopy,
  onStatus,
  onClose,
}: {
  repoRoot: string;
  context: ReturnType<typeof selectionContext>;
  onCopy: (text: string) => void;
  onStatus: (status: string) => void;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [targets, setTargets] = useState<{ id: string; label: string; agent: string }[]>([]);
  const [target, setTarget] = useState(() => localStorage.getItem("rex-review-agent") || "");

  useEffect(() => {
    const controller = new AbortController();
    setTargets([]);
    fetch("/api/targets", { signal: controller.signal, headers: authHeaders })
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Could not find agent panes");
        return data;
      })
      .then(d => {
        setTargets(d.blocks);
        setTarget(current => d.blocks.some((block: { id: string }) => block.id === current) ? current : "");
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setTarget("");
          onStatus(String(error));
        }
      });
    return () => controller.abort();
  }, [context, onStatus]);

  const selectedAgent = targets.find(t => t.id === target)?.agent;
  const agentName = selectedAgent === "Claude" ? "Claude Code" : selectedAgent;
  const agentIcon = selectedAgent ? agentIcons[selectedAgent] : undefined;
  const buildMessage = () => reviewMessage(repoRoot, context, question);

  async function send() {
    if (!targets.some(t => t.id === target)) return;
    onStatus("Sending…");
    try {
      const r = await fetch("/api/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-review-token": token,
        },
        body: JSON.stringify({ blockId: target, message: buildMessage() }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "Delivery failed");
      localStorage.setItem("rex-review-agent", target);
      onStatus("Inserted into selected pane. It was not submitted.");
      onClose();
    } catch (e) {
      onStatus(`Delivery failed: ${String(e)}`);
    }
  }

  return (
    <div
      className={`inline-composer ${stylex.props(styles.inlineComposer).className}`}
      role="region"
      aria-label="Ask Agent about selected lines"
      onKeyDown={e => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className={`composer-heading ${stylex.props(styles.composerHeading).className}`}>
        <div className={`composer-title ${stylex.props(styles.composerTitle).className}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 7 4 4-4 4m8 0h6" /></svg>
          <strong>Ask Agent</strong>
          <span className={`composer-line-badge ${stylex.props(styles.composerLineBadge).className}`}>
            L{context.start}
            {context.end !== context.start ? `–${context.end}` : ""} · {context.side}
          </span>
        </div>
        <button
          type="button"
          className={`composer-close ${stylex.props(styles.composerClose).className}`}
          aria-label="Close composer"
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
        </button>
      </div>
      <textarea
        aria-label="Question for agent"
        value={question}
        onChange={e => setQuestion(e.target.value)}
        placeholder="Ask about these lines…"
        rows={3}
      />
      <div className={`composer-actions ${stylex.props(styles.composerActions).className}`}>
        {targets.length > 0 && (
          <div className={`composer-destination ${stylex.props(styles.composerDestination).className}`}>
            <SelectMenu
              ariaLabel="Target Rex pane"
              title={targets.find(t => t.id === target)?.label || "Choose an agent pane"}
              placeholder="Choose agent pane…"
              value={target}
              options={targets.map(t => ({ value: t.id, label: `${t.agent} · ${t.id.slice(-6)}` }))}
              onChange={setTarget}
              align="start"
              variant="inline"
              icon={<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 3 3-3 3m6 0h4" /></svg>}
            />
          </div>
        )}
        <button className={`ask-agent-button ${stylex.props(styles.askAgentButton).className}`} onClick={() => onCopy(buildMessage())}>
          Copy for agent
        </button>
        {targets.length > 0 && (
          <button
            className={`ask-agent-button ${stylex.props(styles.askAgentButton).className}`}
            disabled={!targets.some(t => t.id === target)}
            onClick={() => void send()}
          >
            {agentIcon && <img className={`agent-icon ${stylex.props(styles.agentIcon).className}`} src={agentIcon} alt="" width="16" height="16" />}
            {agentName ? `Ask ${agentName}` : "Ask Agent"}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
          </button>
        )}
      </div>
    </div>
  );
}

const FileDiffArticle = memo(function FileDiffArticle({
  index,
  fileName,
  patch,
  isViewed,
  density,
  effectiveTheme,
  diffMetrics,
  diffStyle,
  selectedRange,
  selectedContext,
  repoRoot,
  onUnview,
  onSelectRange,
  onClearSelection,
  onCopy,
  onStatus,
}: {
  index: number;
  fileName: string;
  patch: string;
  isViewed: boolean;
  density: "comfortable" | "compact";
  effectiveTheme: ThemeMode;
  diffMetrics: typeof DEFAULT_VIRTUAL_FILE_METRICS;
  diffStyle: React.CSSProperties;
  selectedRange: DiffSelection | null;
  selectedContext?: ReturnType<typeof selectionContext>;
  repoRoot: string;
  onUnview: (name: string) => void;
  onSelectRange: (range: DiffSelection | null, patch: string) => void;
  onClearSelection: () => void;
  onCopy: (text: string) => void;
  onStatus: (status: string) => void;
}) {
  const options = useMemo(() => ({
    unsafeCSS: `:host { --diffs-bg: ${effectiveTheme === "light" ? "#ffffff" : "#19191b"}; }`,
    theme: effectiveTheme === "light" ? "pierre-light" : "pierre-dark",
    themeType: effectiveTheme,
    diffStyle: "unified" as const,
    overflow: "wrap" as const,
    expandUnchanged: false,
    collapsedContextThreshold: 2,
    enableLineSelection: true,
    onLineSelectionEnd: (range: DiffSelection | null) => onSelectRange(range, patch),
  }), [effectiveTheme, onSelectRange, patch]);

  const annotations = useMemo<DiffLineAnnotation[]>(() => selectedRange ? [{
    side: selectedRange.endSide ?? selectedRange.side ?? "additions",
    lineNumber: selectedRange.end,
  }] : NO_ANNOTATIONS, [selectedRange]);

  const renderAnnotation = useCallback(() => (
    selectedContext ? (
      <DiffInlineComposer
        repoRoot={repoRoot}
        context={selectedContext}
        onCopy={onCopy}
        onStatus={onStatus}
        onClose={onClearSelection}
      />
    ) : null
  ), [selectedContext, repoRoot, onCopy, onStatus, onClearSelection]);

  const renderHeaderFilenameSuffix = useCallback(() => (
    <button
      type="button"
      className={`copy-filename ${stylex.props(styles.copyFilename).className}`}
      aria-label={`Copy file path: ${fileName}`}
      title="Copy file path"
      onClick={e => {
        e.stopPropagation();
        onCopy(fileName);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="8" y="8" width="12" height="12" rx="2" />
        <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
      </svg>
    </button>
  ), [fileName, onCopy]);

  return (
    <article id={"f" + index} data-file={fileName}>
      {isViewed ? (
        <button
          className={`collapsed-diff ${stylex.props(styles.collapsedDiff).className}`}
          onClick={() => onUnview(fileName)}
        >
          ✓ Viewed · Show diff
        </button>
      ) : (
        <PatchDiff
          // Row metrics are read only when the renderer mounts.
          key={density}
          patch={patch}
          selectedLines={selectedRange}
          lineAnnotations={annotations}
          renderAnnotation={renderAnnotation}
          renderHeaderFilenameSuffix={renderHeaderFilenameSuffix}
          style={diffStyle}
          options={options}
          metrics={diffMetrics}
        />
      )}
    </article>
  );
});

function App() {
  const [sidebarMode, setSidebarMode] = useState<"changes" | "explorer">("changes");
  const [explorerHost, setExplorerHost] = useState<HTMLDivElement | null>(null);
  const [explorerOpened, setExplorerOpened] = useState(false);
  const explorerRef = useRef<ExplorerHandle>(null);
  const [pendingFile, setPendingFile] = useState<string>();
  const [picker, setPicker] = useState<"files" | "commands" | null>(null);
  const [data, setData] = useState<any>();
  const [mode, setMode] = useState("all");
  const [search, setSearch] = useState("");
  const [activeFile, setActiveFile] = useState<string>();
  const [viewed, setViewed] = useState<Set<string>>(() => new Set());
  const [comments, setComments] = useState<any[]>([]);
  const [selection, setSelection] = useState<Selection>();
  const [repoRevision, setRepoRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const [mobileView, setMobileView] = useState<"diff" | "files">("diff");
  // The old density key also stored automatic defaults, so it cannot identify a manual choice.
  const [densityPreference, setDensity] = useState(() => localStorage.getItem("local-diff-density-preference") || "auto");
  const [compactViewport, setCompactViewport] = useState(() => matchMedia(compactViewportQuery).matches);
  const density = resolveDensity(densityPreference, compactViewport);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarSide, setSidebarSide] = useState<"left" | "right">(
    () => localStorage.getItem("rex-review-sidebar-side") === "right" ? "right" : "left",
  );
  const [sidebarSettingsOpen, setSidebarSettingsOpen] = useState(false);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem("rex-review-theme");
    return saved === "system" || saved === "light" || saved === "dark" ? saved : "dark";
  });
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(() =>
    matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark",
  );
  const effectiveTheme: ThemeMode = themePreference === "system" ? systemTheme : themePreference;
  const sidebarSettingsDialogRef = useRef<HTMLDialogElement>(null);
  const layoutRef = useRef<HTMLElement>(null);
  const previousDiffX = useRef<number | null>(null);
  useLayoutEffect(() => {
    const content =
      layoutRef.current?.querySelector<HTMLElement>(".diff-content");
    const previousX = previousDiffX.current;
    previousDiffX.current = null;
    if (!content || previousX === null) return;
    const offset = previousX - content.getBoundingClientRect().left;
    const animation = content.animate(
      [
        { transform: `translateX(${offset}px)` },
        { transform: "translateX(0)" },
      ],
      {
        duration: 200,
        easing: getComputedStyle(content).getPropertyValue("--ease-out").trim(),
      },
    );
    return () => animation.cancel();
  }, [sidebarOpen]);
  useEffect(() => {
    document.body.dataset.density = density;
  }, [density]);
  useEffect(() => {
    localStorage.setItem("local-diff-density-preference", densityPreference);
  }, [densityPreference]);
  useEffect(() => {
    const query = matchMedia(compactViewportQuery);
    const update = () => setCompactViewport(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    localStorage.setItem("rex-review-sidebar-side", sidebarSide);
  }, [sidebarSide]);
  useEffect(() => {
    const preference = matchMedia("(prefers-color-scheme: light)");
    const update = () => setSystemTheme(preference.matches ? "light" : "dark");
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    document.documentElement.style.colorScheme = effectiveTheme;
    localStorage.setItem("rex-review-theme", themePreference);
  }, [effectiveTheme, themePreference]);
  useEffect(() => {
    const root = document.documentElement;
    const onPointerDown = () => {
      root.dataset.focusSource = "pointer";
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") root.dataset.focusSource = "escape";
      else if (event.key === "Tab") root.dataset.focusSource = "keyboard";
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);
  useEffect(() => {
    const dialog = sidebarSettingsDialogRef.current;
    if (sidebarSettingsOpen && dialog && !dialog.open) dialog.showModal();
    else if (!sidebarSettingsOpen && dialog?.open) dialog.close();
  }, [sidebarSettingsOpen]);
  const load = useCallback(() =>
    fetch("/api/diff?mode=" + mode, { headers: authHeaders })
      .then((r) => r.json())
      .then(setData), [mode]);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void fetch("/api/reviews", { headers: authHeaders })
      .then((r) => r.json())
      .then(setComments);
    const e = new EventSource("/events?token=" + encodeURIComponent(token));
    e.onmessage = () => {
      void loadRef.current();
      setRepoRevision(value => value + 1);
    };
    return () => e.close();
  }, []);
  const { files, fileNames, totals } = useMemo(() => {
    const patch = data?.patch || "";
    const splitFiles: string[] = patch
      .split(/(?=^diff --git )/m)
      .filter((f: string) => f.startsWith("diff --git "));
    const names = splitFiles.map(raw => patchFileName(raw));
    const totals = patchLineTotals(patch);
    return { files: splitFiles, fileNames: names, totals };
  }, [data]);
  const visibleFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    return fileNames
      .map((name, index) => ({ index, name }))
      .filter(file => !query || file.name.toLowerCase().includes(query));
  }, [fileNames, search]);
  function showExplorer() {
    setExplorerOpened(true);
    setSidebarMode("explorer");
  }
  function openQuickFile(path: string) {
    const index = fileNames.indexOf(path);
    setMobileView("diff");
    if (index >= 0) {
      setSidebarMode("changes");
      setSearch("");
      setActiveFile(path);
      setPendingFile(path);
    } else {
      showExplorer();
      setPendingFile(path);
    }
  }
  useLayoutEffect(() => {
    if (!pendingFile || sidebarMode !== "changes") return;
    const index = fileNames.indexOf(pendingFile);
    document.getElementById("f" + index)?.scrollIntoView({ block: "start" });
    setPendingFile(undefined);
  }, [pendingFile, sidebarMode, fileNames]);
  const clearPendingFile = useCallback(() => setPendingFile(undefined), []);
  const commands: QuickCommand[] = [
    { label: "Go to File", shortcut: `${fileShortcutLabel} / /`, run: () => setPicker("files") },
    { label: "View: Show Changes", run: () => { setSidebarMode("changes"); setMobileView("diff"); } },
    { label: "View: Show Explorer", run: () => { showExplorer(); setSidebarOpen(true); setMobileView("files"); } },
    { label: "View: Toggle Sidebar", shortcut: "[", run: () => setSidebarOpen(value => !value) },
    { label: "Settings: Open", run: () => setSidebarSettingsOpen(true) },
    ...(["dark", "light", "system"] as const).map(theme => ({ label: `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`, run: () => setThemePreference(theme) })),
    { label: "Layout: Move Sidebar Left", run: () => setSidebarSide("left") },
    { label: "Layout: Move Sidebar Right", run: () => setSidebarSide("right") },
    { label: "Density: Comfortable", run: () => setDensity("comfortable") },
    { label: "Density: Compact", run: () => setDensity("compact") },
    { label: "Density: Automatic", run: () => setDensity("auto") },
    { label: "Changes: All", run: () => setMode("all") },
    { label: "Changes: Working Tree", run: () => setMode("working") },
    { label: "Changes: Staged", run: () => setMode("staged") },
    ...(sidebarMode === "explorer" ? [
      { label: "Tabs: Next File", shortcut: "Ctrl+Tab", run: () => explorerRef.current?.cycleTab(1) },
      { label: "Tabs: Previous File", shortcut: "Ctrl+Shift+Tab", run: () => explorerRef.current?.cycleTab(-1) },
      { label: "Tabs: Close File", run: () => explorerRef.current?.closeTab() },
    ] : []),
  ];
  useEffect(() => {
    function isEditableTarget(event: KeyboardEvent) {
      for (const node of event.composedPath()) {
        if (!(node instanceof HTMLElement)) continue;
        const tag = node.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node.isContentEditable) return true;
        if (node.getAttribute("role") === "listbox") return true;
      }
      return false;
    }
    function keydown(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || event.altKey) return;
      if (document.querySelector("dialog[open]:not(.quick-switcher)")) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (key === "p" || key === "k")) {
        event.preventDefault();
        event.stopPropagation();
        const nextMode = key === "k" || event.shiftKey ? "commands" : "files";
        setPicker(current => current === nextMode ? null : nextMode);
        return;
      }
      if (!picker && sidebarMode === "explorer" && event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        explorerRef.current?.cycleTab(event.shiftKey ? -1 : 1);
        return;
      }
      if (!picker && !event.metaKey && !event.ctrlKey && !isEditableTarget(event)) {
        if (event.key === "/" || event.key === "t") {
          event.preventDefault();
          setPicker("files");
        } else if (event.key === "?" || event.key === ">") {
          event.preventDefault();
          setPicker("commands");
        } else if (event.key === "[") {
          event.preventDefault();
          setSidebarOpen(value => !value);
        }
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [picker, sidebarMode]);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFallback("");
      setStatus("Copied to clipboard.");
    } catch {
      setCopyFallback(text);
      setStatus("Clipboard unavailable. Select and copy the context below.");
    }
  }, []);
  const choose = useCallback((range: DiffSelection | null, patch: string) => {
    if (!range) {
      setSelection(undefined);
      return;
    }
    setSelection({ patch, range, context: selectionContext(patch, range) });
  }, []);
  const clearSelection = useCallback(() => setSelection(undefined), []);
  const unviewFile = useCallback((name: string) => {
    setViewed(current => {
      const next = new Set(current);
      next.delete(name);
      return next;
    });
  }, []);
  const diffMetrics = useMemo(() => ({
    ...DEFAULT_VIRTUAL_FILE_METRICS,
    hunkLineCount: 25,
    lineHeight: density === "comfortable" ? 22 : 19,
  }), [density]);
  const diffStyle = useMemo(() => ({
    "--diffs-font-size": density === "comfortable" ? "14px" : "12px",
    "--diffs-line-height": `${diffMetrics.lineHeight}px`,
  } as React.CSSProperties), [density, diffMetrics.lineHeight]);
  const showDiffMobile = useCallback(() => setMobileView("diff"), []);
  return (
    <>
      <header className={`app-header ${stylex.props(styles.appHeader).className} ${sidebarMode === "explorer" ? "explorer-mode" : ""}`}>
        <nav className={`mobile-tabs ${stylex.props(styles.mobileTabs).className}`} aria-label="View">
          <button
            type="button"
            aria-label={mobileView === "files" ? "Show diff" : "Show files"}
            title={mobileView === "files" ? "Show diff" : "Show files"}
            aria-pressed={mobileView === "files"}
            onClick={() => setMobileView(current => current === "files" ? "diff" : "files")}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </svg>
          </button>
        </nav>
        <div className={`app-identity ${stylex.props(styles.appIdentity).className}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <path d="M8 8h5" stroke="#ff6b7a" />
            <path d="M8 12h8" />
            <path d="M11 16h5" stroke="#3dd68c" />
          </svg>
          <b>Local Diff</b>
        </div>
        <button
          type="button"
          className={`header-search ${stylex.props(styles.headerSearchButton).className}`}
          aria-label="Go to file"
          title={`Go to file (${fileShortcutLabel} or /)`}
          onClick={() => setPicker("files")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4.5 4.5" />
          </svg>
          <span>Go to file</span>
          <kbd className={stylex.props(styles.headerSearchShortcut).className}>{fileShortcutLabel}</kbd>
        </button>
        <SelectMenu
          className="scope-select-trigger"
          ariaLabel="Change scope"
          value={mode}
          options={SCOPE_OPTIONS}
          onChange={setMode}
          align="end"
        />
        <button
          type="button"
          className={`header-icon-button ${stylex.props(styles.headerIconButton).className}`}
          aria-label="Command palette"
          title={`Command palette (${commandShortcutLabel} or ?)`}
          onClick={() => setPicker("commands")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="m7.5 9.5 3 2.5-3 2.5m5 0h4" />
          </svg>
        </button>
      </header>
      <main
        ref={layoutRef}
        className={`mobile-${mobileView} sidebar-${sidebarSide} ${sidebarOpen ? "" : "sidebar-collapsed"}`}
      >
        <aside>
          <div className={`sidebar-heading ${stylex.props(styles.sidebarHeading).className}`}>
            <button
              className={`sidebar-toggle ${stylex.props(styles.sidebarToggle).className}`}
              aria-label={sidebarOpen ? "Hide files" : "Show files"}
              title={sidebarOpen ? "Hide files" : "Show files"}
              aria-expanded={sidebarOpen}
              onClick={(e) => {
                const animate =
                  e.detail > 0 &&
                  !matchMedia("(prefers-reduced-motion: reduce)").matches;
                const layout = layoutRef.current;
                if (layout) layout.dataset.sidebarMotion = String(animate);
                previousDiffX.current = animate
                  ? (layout
                      ?.querySelector(".diff-content")
                      ?.getBoundingClientRect().left ?? null)
                  : null;
                setSidebarOpen(!sidebarOpen);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
            <nav className={`sidebar-modes ${stylex.props(styles.sidebarModes).className}`} aria-label="Sidebar view">
              <button className={`sidebar-mode-button ${stylex.props(styles.sidebarModeButton).className}`} title="Changes" aria-label="Changes" aria-pressed={sidebarMode === "changes"} onClick={() => setSidebarMode("changes")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 4 7l4 4M4 7h12M16 21l4-4-4-4m4 4H8" /></svg></button>
              <button className={`sidebar-mode-button ${stylex.props(styles.sidebarModeButton).className}`} title="Explorer" aria-label="Explorer" aria-pressed={sidebarMode === "explorer"} onClick={() => { setExplorerOpened(true); setSidebarMode("explorer"); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h10a2 2 0 0 1 2 2v12M4 7h8l4 4v10H4zM12 7v4h4" /></svg></button>
            </nav>
            <h3 hidden={sidebarMode !== "changes"}>
              <span className={`sr-only ${stylex.props(styles.srOnly).className}`}>Changes</span> <span className={`file-count ${stylex.props(styles.fileCount).className}`}>{files.length}</span>
            </h3>
            {sidebarMode === "changes" && (totals.added || totals.deleted) > 0 && (
              <small className={`change-totals ${stylex.props(styles.changeTotals).className}`}>
                <span>+{totals.added}</span> <span>−{totals.deleted}</span>
              </small>
            )}
          </div>
          <div className={`changes-sidebar ${stylex.props(styles.changesSidebar).className}`} hidden={sidebarMode !== "changes"}>
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search files"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {visibleFiles.map(({ index, name }) => (
            <div className={`file-item ${stylex.props(styles.fileItem).className}`} key={index}>
              <a
                href={"#f" + index}
                onClick={() => {
                  setActiveFile(name);
                  setMobileView("diff");
                }}
                aria-current={
                  (activeFile || fileNames[0]) === name ? "location" : undefined
                }
              >
                {name}
              </a>
              <button
                className={`viewed-toggle ${stylex.props(styles.viewedToggle).className}`}
                aria-label={
                  viewed.has(name) ? "Mark as unviewed" : "Mark as viewed"
                }
                aria-pressed={viewed.has(name)}
                onClick={() =>
                  setViewed((current) => {
                    const next = new Set(current);
                    next.has(name) ? next.delete(name) : next.add(name);
                    return next;
                  })
                }
              >
                <svg viewBox="0 0 18 18" aria-hidden="true">
                  <rect x="1" y="1" width="16" height="16" rx="3" />
                  <path d="m4.5 9 3 3 6-6" />
                </svg>
              </button>
            </div>
          ))}
          {search && visibleFiles.length === 0 && <p>No matching files.</p>}
          </div>
          <div className={`explorer-host ${stylex.props(styles.explorerHost).className}`} ref={setExplorerHost} hidden={sidebarMode !== "explorer"} />
          <div className={`sidebar-footer ${stylex.props(styles.sidebarFooter).className}`}>
            <span className={`connection-dot ${stylex.props(styles.connectionDot).className}`} aria-hidden="true" />
            <span>Local</span>
            <span className={`footer-branch ${stylex.props(styles.footerBranch).className}`} title={data?.branch}>
              {data?.branch}
            </span>
            <div className={`sidebar-settings ${stylex.props(styles.sidebarSettings).className}`}>
              <button
                className={`sidebar-settings-trigger ${stylex.props(styles.sidebarSettingsTrigger).className}`}
                aria-label="Sidebar settings"
                title="Sidebar settings"
                aria-expanded={sidebarSettingsOpen}
                onClick={() => setSidebarSettingsOpen(open => !open)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </div>
          </div>
        </aside>
        <SidebarResize />
        <section
          hidden={sidebarMode !== "changes"}
          className={`diff-content ${stylex.props(styles.diffContent).className}`}
          aria-label="Diff viewer"
          onScrollCapture={(e) => {
            if (!(e.target instanceof HTMLElement) || !e.target.classList.contains("code-scroll")) return;
            const current = activeArticle(
              e.currentTarget.querySelectorAll<HTMLElement>("article[data-file]"),
              e.currentTarget.getBoundingClientRect().top + 40,
            );
            if (current) setActiveFile(current.dataset.file);
          }}
        >
          <Virtualizer className={`code-scroll ${stylex.props(styles.codeScroll).className}`} contentClassName={stylex.props(styles.codeScrollContent).className}>
          <details className={`review-notes ${stylex.props(styles.reviewNotes).className}`}>
            <summary>Review notes ({comments.length})</summary>
            {comments.map((c) => (
              <p key={c.id}>
                {c.file} {c.range}: {c.body}
              </p>
            ))}
          </details>
          {files.length ? (
            files.map((f, i) => (
              <FileDiffArticle
                key={fileNames[i] || i}
                index={i}
                fileName={fileNames[i]}
                patch={f}
                isViewed={viewed.has(fileNames[i])}
                density={density}
                effectiveTheme={effectiveTheme}
                diffMetrics={diffMetrics}
                diffStyle={diffStyle}
                selectedRange={selection?.patch === f ? selection.range : null}
                selectedContext={selection?.patch === f ? selection.context : undefined}
                repoRoot={data?.root || ""}
                onUnview={unviewFile}
                onSelectRange={choose}
                onClearSelection={clearSelection}
                onCopy={copy}
                onStatus={setStatus}
              />
            ))
          ) : (
            <div className={`empty-state ${stylex.props(styles.emptyState).className}`}>
              <div className={`empty-icon ${stylex.props(styles.emptyIcon).className}`}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m8 12 3 3 5-6" />
                  <rect x="3" y="3" width="18" height="18" rx="5" />
                </svg>
              </div>
              <h1>{data ? "All caught up" : "Loading changes…"}</h1>
              <p>
                {data
                  ? mode === "staged"
                    ? "No staged changes to review."
                    : mode === "working"
                      ? "No working tree changes to review."
                      : "Your working tree is clean."
                  : "Reading your local repository."}
              </p>
              {data && (
                <small>
                  Edit a file{mode === "staged" ? " and stage it" : ""} to see
                  changes here.
                </small>
              )}
            </div>
          )}
          </Virtualizer>
        </section>
        {explorerOpened && explorerHost && (
          <Suspense fallback={null}>
            <Explorer
              ref={explorerRef}
              sidebar={explorerHost}
              token={token}
              active={sidebarMode === "explorer"}
              theme={effectiveTheme}
              repoRevision={repoRevision}
              pendingFile={sidebarMode === "explorer" ? pendingFile : undefined}
              onPendingFileHandled={clearPendingFile}
              onSelect={showDiffMobile}
            />
          </Suspense>
        )}
      </main>
      {picker && (
        <QuickSwitcher key={picker} mode={picker} token={token} repoRevision={repoRevision} changedFiles={fileNames} commands={commands} onFile={openQuickFile} onClose={() => setPicker(null)} />
      )}
      <dialog
        ref={sidebarSettingsDialogRef}
        className={`settings-dialog ${stylex.props(styles.settingsDialog).className}`}
        aria-labelledby="settings-title"
        onClose={() => setSidebarSettingsOpen(false)}
        onClick={event => {
          if (event.target === event.currentTarget) setSidebarSettingsOpen(false);
        }}
      >
        <header className={`settings-dialog-header ${stylex.props(styles.settingsDialogHeader).className}`}>
          <div>
            <h2 id="settings-title">Settings</h2>
            <p>Review workspace preferences</p>
          </div>
          <button className={`settings-close ${stylex.props(styles.settingsClose).className}`} aria-label="Close settings" onClick={() => setSidebarSettingsOpen(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div className={`settings-dialog-body ${stylex.props(styles.settingsDialogBody).className}`}>
          <nav className={`settings-nav ${stylex.props(styles.settingsNav).className}`} aria-label="Settings sections">
            <span className={`settings-nav-item selected ${stylex.props(styles.settingsNavItem).className}`} aria-current="page">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>
              Appearance
            </span>
          </nav>
          <section className={`settings-content ${stylex.props(styles.settingsContent).className}`} aria-label="Appearance settings">
            <section className="appearance-setting" aria-labelledby="settings-sidebar-title">
              <h4 id="settings-sidebar-title">Sidebar</h4>
              <p>Choose where the review sidebar appears.</p>
              <div className={`layout-choices ${stylex.props(styles.layoutChoices).className}`} role="radiogroup" aria-label="Sidebar position">
                {(["left", "right"] as const).map(side => (
                  <label className={`layout-choice ${stylex.props(styles.layoutChoice).className}${sidebarSide === side ? " selected" : ""}`} key={side}>
                    <input
                      type="radio"
                      name="sidebar-position"
                      value={side}
                      checked={sidebarSide === side}
                      onChange={() => setSidebarSide(side)}
                    />
                    <span className={`layout-choice-heading ${stylex.props(styles.layoutChoiceHeading).className}`}>
                      <span className={`layout-choice-label ${stylex.props(styles.layoutChoiceLabel).className}`}>Sidebar on the {side}</span>
                      <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                        {sidebarSide === side && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                      </span>
                    </span>
                    <span className={`layout-preview layout-preview-${side} ${stylex.props(styles.layoutPreview, side === "right" && styles.layoutPreviewRight).className}`} aria-hidden="true">
                      <span className={`layout-preview-chrome ${stylex.props(styles.layoutPreviewChrome).className}`}><i /><i /><i /></span>
                      <span className={`layout-preview-sidebar ${stylex.props(styles.layoutPreviewSidebar).className}`}><i /><i /><i /><i /></span>
                      <span className={`layout-preview-main ${stylex.props(styles.layoutPreviewMain).className}`}>
                        <i /><i /><i /><i /><i /><i />
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
            <section className="appearance-setting" aria-labelledby="settings-theme-title">
              <h4 id="settings-theme-title">Theme</h4>
              <p>Choose the color theme for the review workspace.</p>
              <div className={`theme-choices ${stylex.props(styles.themeChoices).className}`} role="radiogroup" aria-label="Color theme">
                {(["system", "light", "dark"] as const).map(theme => (
                  <label className={`theme-choice ${stylex.props(styles.themeChoice).className}${themePreference === theme ? " selected" : ""}`} key={theme}>
                    <input type="radio" name="color-theme" value={theme} checked={themePreference === theme} onChange={() => setThemePreference(theme)} />
                    <span className={`theme-swatch theme-swatch-${theme} ${stylex.props(styles.themeSwatch, theme === "dark" && styles.themeSwatchDark, theme === "light" && styles.themeSwatchLight, theme === "system" && styles.themeSwatchSystem).className}`} aria-hidden="true"><i /><i /></span>
                    <span className={`layout-choice-heading ${stylex.props(styles.layoutChoiceHeading).className}`}>
                      <span className={`theme-choice-label ${stylex.props(styles.themeChoiceLabel).className}`}>{theme[0].toUpperCase() + theme.slice(1)}</span>
                      <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                        {themePreference === theme && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
            <section className="appearance-setting" aria-labelledby="settings-density-title">
              <h4 id="settings-density-title">Display density</h4>
              <p>Automatic uses compact spacing in smaller panes and comfortable spacing in larger panes.</p>
              <div className={stylex.props(styles.densityChoices).className} role="radiogroup" aria-label="Display density">
                {(["auto", "comfortable", "compact"] as const).map(option => (
                  <label className={`density-choice ${stylex.props(styles.densityChoice).className}${densityPreference === option ? " selected" : ""}`} key={option}>
                    <input type="radio" name="display-density" value={option} checked={densityPreference === option} onChange={() => setDensity(option)} />
                    <span className={stylex.props(styles.themeChoiceLabel).className}>{option === "auto" ? "Automatic" : option[0].toUpperCase() + option.slice(1)}</span>
                    <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                      {densityPreference === option && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                    </span>
                  </label>
                ))}
              </div>
            </section>
          </section>
        </div>
      </dialog>
      {status && (
        <div className={`status ${stylex.props(styles.status).className}`} role="status">
          {status}
          {copyFallback && <textarea aria-label="Context to copy" readOnly value={copyFallback} rows={6} onFocus={event => event.currentTarget.select()} />}
        </div>
      )}
    </>
  );
}
class ErrorBoundary extends React.Component<
  React.PropsWithChildren,
  { error?: Error }
> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <pre className={`app-error ${stylex.props(styles.appError).className}`}>
        local-diff could not render this diff: {this.state.error.message}
      </pre>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <WorkerPoolContextProvider poolOptions={workerPoolOptions} highlighterOptions={workerHighlighterOptions}>
      <App />
    </WorkerPoolContextProvider>
  </ErrorBoundary>,
);
