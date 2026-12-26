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
import { FileDiff, Virtualizer, WorkerPoolContextProvider, useVirtualizer, useWorkerPool } from "@pierre/diffs/react";
import { activeArticle } from "./activeArticle";
import {
  DEFAULT_VIRTUAL_FILE_METRICS,
  VirtualizedFileDiff,
  type FileDiffOptions,
  type DiffLineAnnotation,
  type FileDiffContentsLoader,
  type FileDiffLoadedFiles,
  type Virtualizer as DiffVirtualizer,
} from "@pierre/diffs";
import { detectAutoCollapse } from "../shared/autoCollapse";
import { diffCacheKey, fileCacheKey } from "../shared/cacheKey";
import type { DiffFileSummary } from "../shared/diffSummary";
import { parseDiffOptions } from "./diffEngine";
import {
  createPatchLoadCoordinator,
  normalizeDiffPayload,
  type PatchFetchPriority,
} from "./progressiveDiff";
import { parsePatchWithCacheKey } from "./parsePatch";
import DiffsWorker from "@pierre/diffs/worker/worker.js?worker";
import { clampWorkerPoolSize, WORKER_AST_CACHE_SIZE } from "./workerPoolConfig";
import {
  patchLineTotals,
  reviewMessage,
  reviewBatchMarkdown,
  selectionContext,
  type DiffSelection,
} from "../shared/review";
import "./style.css";
import type { ExplorerHandle } from "./Explorer";
import { InlineAgentComposer } from "./InlineAgentComposer";
import { QuickSwitcher, type QuickCommand } from "./QuickSwitcher";
import { LoadingStatus } from "./LoadingStatus";
import { SelectMenu } from "./SelectMenu";
import { SidebarResize } from "./SidebarResize";
import {
  compactViewportQuery,
  resolveDensity,
  resolveDiffStyle,
  type DiffStylePreference,
} from "./density";
import {
  THEME_PALETTES,
  resolvePalette,
  resolveThemePreference,
  type ThemeMode,
  type ThemePalette,
  type ThemePaletteId,
  type ThemePreference,
} from "./palettes";
import {
  attachSmoothScrollController,
  estimateDiffPlaceholderHeight,
  scrollArticleToTop,
  terminalScrollBoost,
} from "./virtualizerSync";

const initialPalette = resolvePalette(typeof localStorage !== "undefined" ? localStorage.getItem("local-diff-palette") : null);
const poolOptions = {
  workerFactory: () => new DiffsWorker({ name: "local-diff-shiki" }),
  poolSize: clampWorkerPoolSize(navigator.hardwareConcurrency),
  totalASTLRUCacheSize: WORKER_AST_CACHE_SIZE,
};
const { preferredDiffLib } = parseDiffOptions;
const workerHighlighterOptions = {
  theme: { dark: initialPalette.darkTheme, light: initialPalette.lightTheme },
  preferredDiffLib,
};

const diffInstances = new WeakMap<Element, VirtualizedFileDiff>();
const trackDiff: FileDiffOptions<undefined, undefined>["onPostRender"] = (node, instance, phase) => {
  if (phase === "unmount") diffInstances.delete(node);
  else if (instance instanceof VirtualizedFileDiff) diffInstances.set(node, instance);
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
const DIFF_VIRTUALIZER_CONFIG = {
  overscrollSize: 600,
  intersectionObserverMargin: 1800,
  resizeDebugging: false,
};
const SCOPE_OPTIONS = [
  { value: "all", label: "All changes" },
  { value: "working", label: "Working tree" },
  { value: "staged", label: "Staged" },
  { value: "checkpoint", label: "Since checkpoint" },
] as const;
function CheckpointAge({ createdAt }: { createdAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.max(0, Math.floor((now - createdAt) / 60_000));
  const age = minutes === 0 ? "Just now"
    : minutes < 60 ? `${minutes} min ago`
    : minutes < 1440 ? `${Math.floor(minutes / 60)} hr ago`
    : `${Math.floor(minutes / 1440)} d ago`;
  const date = new Date(createdAt);
  return <time className="checkpoint-age" dateTime={date.toISOString()} title={date.toLocaleString()}>{age}</time>;
}

const NO_ANNOTATIONS: DiffLineAnnotation[] = [];
type Selection = {
  id: string;
  patch: string;
  range: DiffSelection;
  context: ReturnType<typeof selectionContext>;
};
type ReviewNote = { id: string; context: Selection["context"]; body: string; queued: boolean };

const FileDiffArticle = memo(function FileDiffArticle({
  fileName,
  oldPath,
  oldSha,
  newSha,
  patch,
  patchError,
  added,
  deleted,
  binary,
  patchBytes,
  mode,
  ignoreWhitespace,
  gitStatus,
  onStage,
  isViewed,
  isExpanded,
  effectiveTheme,
  palette,
  resolvedDiffStyle,
  wrapLines,
  diffMetrics,
  diffStyle,
  selectedRange,
  selectedContext,
  draft,
  repoRoot,
  onUnview,
  onExpand,
  onNeedPatch,
  onSelectRange,
  onClearSelection,
  onCopy,
  onStatus,
}: {
  fileName: string;
  oldPath?: string;
  oldSha?: string;
  newSha?: string;
  patch: string | undefined;
  patchError?: string;
  added?: number;
  deleted?: number;
  binary?: boolean;
  patchBytes?: number;
  mode: string;
  ignoreWhitespace: boolean;
  gitStatus: string;
  onStage: (name: string, action: "stage" | "unstage") => Promise<void>;
  isViewed: boolean;
  isExpanded: boolean;
  effectiveTheme: ThemeMode;
  palette: ThemePalette;
  resolvedDiffStyle: "unified" | "split";
  wrapLines: boolean;
  diffMetrics: typeof DEFAULT_VIRTUAL_FILE_METRICS;
  diffStyle: React.CSSProperties;
  selectedRange: DiffSelection | null;
  draft?: React.ComponentProps<typeof InlineAgentComposer>["draft"];
  selectedContext?: ReturnType<typeof selectionContext>;
  repoRoot: string;
  onUnview: (name: string) => void;
  onExpand: (name: string) => void;
  onNeedPatch: (name: string, priority?: PatchFetchPriority) => void;
  onSelectRange: (range: DiffSelection | null, patch: string) => void;
  onClearSelection: () => void;
  onCopy: (text: string) => void;
  onStatus: (status: string) => void;
}) {
  const articleRef = useRef<HTMLElement | null>(null);
  const loadDiffFiles = useCallback<FileDiffContentsLoader>(async fileDiff => {
    const params = new URLSearchParams({ mode, path: fileDiff.name });
    if (fileDiff.prevName && fileDiff.prevName !== fileDiff.name) {
      params.set("oldPath", fileDiff.prevName);
    }
    if (fileDiff.type === "rename-pure") {
      params.set("pureRename", "1");
    }
    const response = await fetch(`/api/diff-files?${params.toString()}`, { headers: authHeaders });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error || `Could not load context for ${fileDiff.name}`);
    }
    const oldSha = response.headers?.get?.("x-old-blob-sha");
    const newSha = response.headers?.get?.("x-new-blob-sha");
    const loaded = (await response.json()) as FileDiffLoadedFiles;
    const newFile = {
      ...loaded.newFile,
      cacheKey: fileCacheKey(loaded.newFile.name, loaded.newFile.contents, newSha),
    };
    if (loaded.oldFile === null) {
      return { oldFile: null, newFile };
    }
    return {
      oldFile: {
        ...loaded.oldFile,
        cacheKey: fileCacheKey(loaded.oldFile.name, loaded.oldFile.contents, oldSha),
      },
      newFile,
    };
  }, [mode]);

  const options = useMemo(() => ({
    unsafeCSS: `:host { --diffs-bg: ${effectiveTheme === "light" ? palette.lightDiffBg : palette.darkDiffBg}; }`,
    theme: effectiveTheme === "light" ? palette.lightTheme : palette.darkTheme,
    themeType: effectiveTheme,
    diffStyle: resolvedDiffStyle,
    overflow: (wrapLines ? "wrap" : "scroll") as "wrap" | "scroll",
    expandUnchanged: false,
    collapsedContextThreshold: 2,
    loadDiffFiles,
    parseDiffOptions,
    onPostRender: trackDiff,
    enableLineSelection: true,
    onLineSelectionEnd: (range: DiffSelection | null) => {
      if (patch) onSelectRange(range, patch);
    },
  }), [effectiveTheme, palette, resolvedDiffStyle, wrapLines, loadDiffFiles, onSelectRange, patch]);

  const annotations = useMemo<DiffLineAnnotation[]>(() => selectedRange ? [{
    side: selectedRange.endSide ?? selectedRange.side ?? "additions",
    lineNumber: selectedRange.end,
  }] : NO_ANNOTATIONS, [selectedRange]);

  const renderAnnotation = useCallback(() => (
    selectedContext ? (
      <InlineAgentComposer
        token={token}
        repoRoot={repoRoot}
        startLine={selectedContext.start}
        endLine={selectedContext.end}
        side={selectedContext.side}
        buildMessage={question => reviewMessage(repoRoot, selectedContext, question)}
        onStatus={onStatus}
        onClose={onClearSelection}
        draft={draft}
      />
    ) : null
  ), [selectedContext, repoRoot, onStatus, onClearSelection, draft]);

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

  const renderHeaderMetadata = useCallback(() => (
    <FileStageActions name={fileName} mode={mode} gitStatus={gitStatus} onStage={onStage} />
  ), [fileName, mode, gitStatus, onStage]);

  const patchCacheKey = useMemo(
    () => patch ? diffCacheKey({
      name: fileName,
      oldName: oldPath,
      patch,
      oldSha,
      newSha,
      ignoreWhitespace,
    }) : undefined,
    [fileName, oldPath, patch, oldSha, newSha, ignoreWhitespace],
  );

  const autoCollapse = useMemo(
    () => detectAutoCollapse({ fileName, added, deleted, patchBytes, patch: patch || undefined }),
    [fileName, added, deleted, patchBytes, patch],
  );
  const lineTotals = useMemo(
    () => (typeof added === "number" && typeof deleted === "number")
      ? { added, deleted }
      : (patch ? patchLineTotals(patch) : { added: 0, deleted: 0 }),
    [added, deleted, patch],
  );
  const shouldAutoCollapse = Boolean(autoCollapse && !isExpanded);
  const fileDiff = useMemo(
    () => !isViewed && !shouldAutoCollapse && patch?.trim() ? parsePatchWithCacheKey(patch, patchCacheKey) : undefined,
    [isViewed, shouldAutoCollapse, patch, patchCacheKey],
  );
  const [nearViewport, setNearViewport] = useState(false);
  const needsLazyPatch = patch === undefined && !isViewed && !shouldAutoCollapse;

  useEffect(() => {
    if (!needsLazyPatch) return;
    const element = articleRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      onNeedPatch(fileName, "normal");
      return;
    }
    const root = element.closest<HTMLElement>(".code-scroll");
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.disconnect();
            setNearViewport(true);
            onNeedPatch(fileName, "normal");
            break;
          }
        }
      },
      { root, rootMargin: `${DIFF_VIRTUALIZER_CONFIG.overscrollSize * 3}px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [needsLazyPatch, fileName, onNeedPatch]);

  const estimatedPlaceholderHeight = estimateDiffPlaceholderHeight({
    added: lineTotals.added,
    deleted: lineTotals.deleted,
    diffStyle: resolvedDiffStyle,
    lineHeight: diffMetrics.lineHeight || 20,
    diffHeaderHeight: diffMetrics.diffHeaderHeight,
    spacing: diffMetrics.spacing,
  });

  return (
    <article ref={articleRef} id={"f-" + encodeURIComponent(fileName)} data-file={fileName}>
      {isViewed ? (
        <div className="viewed-file-header">
          <button
            className={`collapsed-diff ${stylex.props(styles.collapsedDiff).className}`}
            onClick={() => onUnview(fileName)}
          >
            ✓ Viewed · Show diff
          </button>
          <FileStageActions name={fileName} mode={mode} gitStatus={gitStatus} onStage={onStage} />
        </div>
      ) : shouldAutoCollapse && autoCollapse ? (
        <div className={`auto-collapsed-diff ${stylex.props(styles.autoCollapsedCard).className}`} data-collapse-reason={autoCollapse.kind}>
          <div className={stylex.props(styles.autoCollapsedTitle).className}>
            <span className={stylex.props(styles.autoCollapsedPath).className}>{fileName}</span>
            {renderHeaderFilenameSuffix()}
            {(lineTotals.added > 0 || lineTotals.deleted > 0) && (
              <small className={`change-totals ${stylex.props(styles.changeTotals).className}`}>
                <span>+{lineTotals.added}</span> <span>−{lineTotals.deleted}</span>
              </small>
            )}
            <span className={`auto-collapsed-badge ${stylex.props(styles.autoCollapsedBadge).className}`}>
              {autoCollapse.label}
            </span>
          </div>
          <div className={stylex.props(styles.autoCollapsedActions).className}>
            <button
              type="button"
              className={`load-collapsed-diff ${stylex.props(styles.autoCollapsedButton).className}`}
              aria-label={`Load diff for ${fileName}`}
              onClick={() => onExpand(fileName)}
            >
              Load diff
            </button>
            <FileStageActions name={fileName} mode={mode} gitStatus={gitStatus} onStage={onStage} />
          </div>
        </div>
      ) : patch === undefined ? (
        <div style={{ minHeight: estimatedPlaceholderHeight, contentVisibility: "auto" }}>
          <div className={`auto-collapsed-diff ${stylex.props(styles.autoCollapsedCard).className}`}>
            <div className={stylex.props(styles.autoCollapsedTitle).className}>
              <span className={stylex.props(styles.autoCollapsedPath).className}>{fileName}</span>
              {renderHeaderFilenameSuffix()}
              {(lineTotals.added > 0 || lineTotals.deleted > 0) && (
                <small className={`change-totals ${stylex.props(styles.changeTotals).className}`}>
                  <span>+{lineTotals.added}</span> <span>−{lineTotals.deleted}</span>
                </small>
              )}
              {binary && (
                <span className={`auto-collapsed-badge ${stylex.props(styles.autoCollapsedBadge).className}`}>
                  Binary
                </span>
              )}
            </div>
            <div className={stylex.props(styles.autoCollapsedActions).className}>
              <FileStageActions name={fileName} mode={mode} gitStatus={gitStatus} onStage={onStage} />
            </div>
          </div>
          {patchError ? (
            <div className="diff-load-error" role="alert">
              <span>{patchError}</span>
              <button type="button" onClick={() => onNeedPatch(fileName, "high")}>Retry</button>
            </div>
          ) : (
            <div className="file-loading" style={{ minHeight: Math.min(220, Math.max(56, estimatedPlaceholderHeight - 48)) }}>
              {nearViewport && <LoadingStatus label={`Loading ${fileName}`} />}
            </div>
          )}
        </div>
      ) : !fileDiff ? (
        <div className={`auto-collapsed-diff ${stylex.props(styles.autoCollapsedCard).className}`}>
          <div className={stylex.props(styles.autoCollapsedTitle).className}>
            <span className={stylex.props(styles.autoCollapsedPath).className}>{fileName}</span>
            {renderHeaderFilenameSuffix()}
            <span className={`auto-collapsed-badge ${stylex.props(styles.autoCollapsedBadge).className}`}>
              {binary ? "Binary file" : "No text changes"}
            </span>
          </div>
          <div className={stylex.props(styles.autoCollapsedActions).className}>
            <FileStageActions name={fileName} mode={mode} gitStatus={gitStatus} onStage={onStage} />
          </div>
        </div>
      ) : (
        <FileDiff
          fileDiff={fileDiff}
          selectedLines={selectedRange}
          lineAnnotations={annotations}
          renderAnnotation={renderAnnotation}
          renderHeaderFilenameSuffix={renderHeaderFilenameSuffix}
          renderHeaderMetadata={renderHeaderMetadata}
          style={diffStyle}
          options={options}
          metrics={diffMetrics}
        />
      )}
    </article>
  );
});

function VirtualizerBridge({
  virtualizerRef,
  onActiveScrollFrame,
  onScrollingChange,
}: {
  virtualizerRef: React.MutableRefObject<DiffVirtualizer | undefined>;
  onActiveScrollFrame: (scroller: HTMLElement, delta: number) => void;
  onScrollingChange: (moving: boolean) => void;
}) {
  const virtualizer = useVirtualizer();
  virtualizerRef.current = virtualizer;
  const markerRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const rootFromVirtualizer = virtualizer?.getRoot?.();
    const scroller = rootFromVirtualizer instanceof HTMLElement
      ? rootFromVirtualizer
      : markerRef.current?.closest<HTMLElement>(".code-scroll") ?? null;
    if (!scroller) return;
    const controller = attachSmoothScrollController({
      scroller,
      virtualizer,
      onActiveScrollFrame,
      onScrollingChange,
    });
    return () => controller.dispose();
  }, [virtualizer, onActiveScrollFrame, onScrollingChange]);
  return <span ref={markerRef} hidden aria-hidden="true" />;
}

function FileStageActions({ name, mode, gitStatus, onStage }: {
  name: string;
  mode: string;
  gitStatus: string;
  onStage: (name: string, action: "stage" | "unstage") => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  async function stage(action: "stage" | "unstage") {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try { await onStage(name, action); }
    finally { pendingRef.current = false; setPending(false); }
  }
  return (
    <span className="file-stage-actions" onClick={event => event.stopPropagation()}>
      {(["unstage", "stage"] as const).map(action => {
        const code = gitStatus;
        const conflicted = code.includes("U") || ["AA", "DD"].includes(code);
        const available = action === "stage"
          ? mode !== "staged" && code[1] !== " "
          : mode !== "working" && code[0] !== " " && code[0] !== "?";
        if (!available || conflicted) return null;
        const label = `${action === "stage" ? "Stage" : "Unstage"} all changes in ${name}`;
        return (
          <button
            key={action}
            type="button"
            className={`stage-action ${stylex.props(styles.viewedToggle).className}`}
            data-action={action}
            aria-label={label}
            title={label}
            disabled={pending}
            aria-busy={pending}
            onClick={() => void stage(action)}
          >
            <svg viewBox="0 0 18 18" aria-hidden="true">
              <path d={action === "stage" ? "M4 9h10M9 4v10" : "M4 9h10"} />
            </svg>
          </button>
        );
      })}
    </span>
  );
}

const FileChangeRow = memo(function FileChangeRow({
  name, isActive, isViewed, onNavigate, onToggleViewed,
}: {
  name: string;
  isActive: boolean;
  isViewed: boolean;
  onNavigate: (event: React.MouseEvent<HTMLAnchorElement>, name: string) => void;
  onToggleViewed: (name: string) => void;
}) {
  return (
    <div className={`file-item ${stylex.props(styles.fileItem).className}`}>
      <a
        href={"#f-" + encodeURIComponent(name)}
        onClick={e => onNavigate(e, name)}
        aria-current={isActive ? "location" : undefined}
      >
        {name}
      </a>
      <button
        className={`viewed-toggle ${stylex.props(styles.viewedToggle).className}`}
        aria-label={
          isViewed ? "Mark as unviewed" : "Mark as viewed"
        }
        role="checkbox"
        aria-checked={isViewed}
        onClick={() => onToggleViewed(name)}
      >
        <svg viewBox="0 0 18 18" aria-hidden="true">
          <rect x="1" y="1" width="16" height="16" rx="3" />
          <path d="m4.5 9 3 3 6-6" />
        </svg>
      </button>
    </div>
  );
});

function App() {
  const workerPool = useWorkerPool();
  const virtualizerRef = useRef<DiffVirtualizer | undefined>(undefined);
  const suppressScrollActiveRef = useRef(false);
  const suppressScrollFrameRef = useRef<number | null>(null);
  const [sidebarMode, setSidebarMode] = useState<"changes" | "explorer">("changes");
  const [explorerHost, setExplorerHost] = useState<HTMLDivElement | null>(null);
  const [explorerOpened, setExplorerOpened] = useState(false);
  const explorerRef = useRef<ExplorerHandle>(null);
  const [pendingFile, setPendingFile] = useState<string>();
  const [picker, setPicker] = useState<"files" | "commands" | "palettes" | null>(null);
  const [data, setData] = useState<any>();
  const [loadedPatches, setLoadedPatches] = useState<Record<string, { signature: string; patch: string }>>(() => ({}));
  const [patchErrors, setPatchErrors] = useState<Record<string, string>>(() => ({}));
  const scrollingRef = useRef(false);
  const deferredPatchesRef = useRef(new Map<string, { signature: string; patch: string }>());
  const patchFrame = useRef<number | undefined>(undefined);
  const patchAnchor = useRef<{ element: HTMLElement; top: number; scroller: HTMLElement; scrollTop: number } | undefined>(undefined);
  const [loadError, setLoadError] = useState("");
  const loadController = useRef<AbortController | null>(null);
  const [mode, setMode] = useState("all");
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const checkpointAt: number | null = data?.checkpoint?.createdAt ?? null;
  const checkpointUnavailable = data?.checkpoint?.unavailable === true;
  const checkpointAction = checkpointAt || checkpointUnavailable ? "Replace checkpoint" : "Create checkpoint";
  const [search, setSearch] = useState("");
  const [activeFile, setActiveFile] = useState<string>();
  const activeFileRef = useRef(activeFile);
  useLayoutEffect(() => { activeFileRef.current = activeFile; }, [activeFile]);
  const [reviewViewed, setReviewViewed] = useState<Set<string>>(() => new Set());
  const [checkpointViewed, setCheckpointViewed] = useState<Set<string>>(() => new Set());
  const viewed = mode === "checkpoint" ? checkpointViewed : reviewViewed;
  const setViewed = mode === "checkpoint" ? setCheckpointViewed : setReviewViewed;
  useEffect(() => setCheckpointViewed(new Set()), [checkpointAt, data?.branch]);
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(() => new Set());
  const [comments, setComments] = useState<any[]>([]);
  const [selection, setSelection] = useState<Selection>();
  const [notes, setNotes] = useState<Record<string, ReviewNote>>({});
  const updateNote = useCallback((note: ReviewNote) => {
    setNotes(current => ({ ...current, [note.id]: note }));
  }, []);
  const selectedNote = selection && notes[selection.id];
  const draft = useMemo(() => selection ? {
    body: selectedNote?.body ?? "",
    edit: (body: string) => updateNote({ id: selection.id, context: selection.context, body, queued: false }),
    queue: () => {
      if (!selectedNote?.body.trim()) return;
      updateNote({ ...selectedNote, queued: true });
      setSelection(undefined);
    },
  } : undefined, [selection, selectedNote, updateNote]);
  const [repoRevision, setRepoRevision] = useState(0);
  const [status, setStatusText] = useState("");
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setStatus = useCallback((message: string, autoDismiss = message === "Copied to clipboard.") => {
    clearTimeout(statusTimer.current);
    setStatusText(message);
    if (autoDismiss) {
      statusTimer.current = setTimeout(() => setStatusText(""), 1800);
    }
  }, []);
  useEffect(() => () => clearTimeout(statusTimer.current), []);
  const stagingQueue = useRef(Promise.resolve());
  const [copyFallback, setCopyFallback] = useState("");
  const [mobileView, setMobileView] = useState<"diff" | "files">("diff");
  // The old density key also stored automatic defaults, so it cannot identify a manual choice.
  const [densityPreference, setDensity] = useState(() => localStorage.getItem("local-diff-density-preference") || "auto");
  const [compactViewport, setCompactViewport] = useState(() => matchMedia(compactViewportQuery).matches);
  const density = resolveDensity(densityPreference, compactViewport);
  const [diffStylePreference, setDiffStylePreference] = useState<DiffStylePreference>(() => {
    const saved = localStorage.getItem("local-diff-style-preference");
    return saved === "unified" || saved === "split" || saved === "auto" ? saved : "auto";
  });
  const [wideDiffViewport, setWideDiffViewport] = useState(() => typeof window === "undefined" || window.innerWidth >= 900);
  const resolvedDiffStyle = resolveDiffStyle(diffStylePreference, wideDiffViewport);
  const [wrapLines, setWrapLines] = useState(() => localStorage.getItem("local-diff-wrap") !== "false");
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(() => localStorage.getItem("local-diff-ignore-whitespace") === "true");
  const [sidebarOverride, setSidebarOpen] = useState<boolean>();
  const sidebarOpen = sidebarOverride ?? wideDiffViewport;
  const [sidebarSide, setSidebarSide] = useState<"left" | "right">(
    () => localStorage.getItem("rex-review-sidebar-side") === "right" ? "right" : "left",
  );
  const [sidebarSettingsOpen, setSidebarSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"appearance" | "diff">("appearance");
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    resolveThemePreference(localStorage.getItem("local-diff-theme")),
  );
  const [paletteId, setPaletteId] = useState<ThemePaletteId>(() => resolvePalette(localStorage.getItem("local-diff-palette")).id);
  const activePalette = useMemo(() => resolvePalette(paletteId), [paletteId]);
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(() =>
    matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark",
  );
  const effectiveTheme: ThemeMode = themePreference === "system" ? systemTheme : themePreference;
  const sidebarSettingsDialogRef = useRef<HTMLDialogElement>(null);
  const layoutRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const pane = layoutRef.current;
    if (!isTerminalHost || !pane) return;
    let previousTime = -Infinity;
    let previousDelta = 0;
    const boostScroll = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".inline-composer")) return;
      const scroller = target.closest(".code-scroll");
      if (!scroller) return;
      const elapsed = previousDelta * event.deltaY > 0 ? event.timeStamp - previousTime : Infinity;
      previousTime = event.timeStamp;
      previousDelta = event.deltaY;
      const boost = terminalScrollBoost(event.deltaY, elapsed);
      if (boost) scroller.scrollBy(0, boost);
    };
    pane.addEventListener("wheel", boostScroll, { passive: true });
    return () => pane.removeEventListener("wheel", boostScroll);
  }, []);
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
    localStorage.setItem("local-diff-style-preference", diffStylePreference);
  }, [diffStylePreference]);
  useEffect(() => {
    localStorage.setItem("local-diff-wrap", String(wrapLines));
  }, [wrapLines]);
  useEffect(() => {
    localStorage.setItem("local-diff-ignore-whitespace", String(ignoreWhitespace));
  }, [ignoreWhitespace]);
  useEffect(() => {
    const query = matchMedia(compactViewportQuery);
    const update = () => setCompactViewport(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const pane = layoutRef.current;
    if (!pane || typeof ResizeObserver === "undefined") return;
    const update = () => setWideDiffViewport(getComputedStyle(pane).getPropertyValue("--wide-review-pane").trim() !== "0");
    const observer = new ResizeObserver(update);
    observer.observe(pane);
    update();
    return () => observer.disconnect();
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
    document.documentElement.dataset.palette = activePalette.id;
    document.documentElement.style.colorScheme = effectiveTheme;
    localStorage.setItem("local-diff-theme", themePreference);
    localStorage.setItem("local-diff-palette", activePalette.id);
  }, [effectiveTheme, themePreference, activePalette]);
  useEffect(() => {
    void workerPool?.setRenderOptions({
      theme: { dark: activePalette.darkTheme, light: activePalette.lightTheme },
      preferredDiffLib,
    });
  }, [workerPool, activePalette]);
  useEffect(() => {
    const root = document.documentElement;
    const onPointerDown = () => {
      root.dataset.focusSource = "pointer";
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") root.dataset.focusSource = "escape";
      else if (event.key === "Tab" || event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
        root.dataset.focusSource = "keyboard";
      }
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
    if (!sidebarSettingsOpen || !dialog) return;
    const previousFocus = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [sidebarSettingsOpen]);
  const patchCoordinatorRef = useRef<ReturnType<typeof createPatchLoadCoordinator> | null>(null);
  if (!patchCoordinatorRef.current) {
    patchCoordinatorRef.current = createPatchLoadCoordinator(async (req, signal) => {
      const params = new URLSearchParams({ mode: req.mode, path: req.path });
      if (req.oldPath && req.oldPath !== req.path) params.set("oldPath", req.oldPath);
      if (req.ignoreWhitespace) params.set("ignoreWhitespace", "1");
      const response = await fetch(`/api/diff-patch?${params.toString()}`, {
        headers: authHeaders,
        signal,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || `Could not load diff for ${req.path}`);
      return typeof payload?.patch === "string" ? payload.patch : "";
    }, 4, async (requests, signal) => {
      const { mode, ignoreWhitespace } = requests[0];
      const response = await fetch("/api/diff-patches", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ mode, ignoreWhitespace, paths: requests.map(req => req.path) }),
        signal,
      });
      return response.ok ? response.json() : [];
    });
  }
  useEffect(() => {
    patchCoordinatorRef.current?.reset();
    deferredPatchesRef.current.clear();
    setLoadedPatches({});
    setPatchErrors({});
  }, [mode, ignoreWhitespace]);
  useEffect(() => () => {
    patchCoordinatorRef.current?.reset();
    if (patchFrame.current !== undefined) cancelAnimationFrame(patchFrame.current);
  }, []);

  const load = useCallback(() => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoadError("");
    const params = new URLSearchParams({ mode });
    if (ignoreWhitespace) params.set("ignoreWhitespace", "1");
    return fetch(`/api/diff-summary?${params.toString()}`, { headers: authHeaders, signal: controller.signal })
      .then(async response => {
        if (response.status === 404) {
          return fetch(`/api/diff?${params.toString()}`, { headers: authHeaders, signal: controller.signal });
        }
        return response;
      })
      .then(async response => {
        const next = await response.json();
        if (!response.ok) throw new Error(next.error || "Could not load changes.");
        if (!controller.signal.aborted) {
          setData(next);
          if (Array.isArray(next?.files)) {
            const nextSignatures = new Map<string, string>(
              (next.files as DiffFileSummary[]).map(item => [item.name, item.signature]),
            );
            setLoadedPatches(current => {
              let changed = false;
              const retained: Record<string, { signature: string; patch: string }> = {};
              for (const [name, entry] of Object.entries(current)) {
                if (nextSignatures.get(name) === entry.signature) {
                  retained[name] = entry;
                } else {
                  changed = true;
                }
              }
              return changed ? retained : current;
            });
          }
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Could not load changes.");
      });
  }, [mode, ignoreWhitespace]);
  const loadRef = useRef(load);
  loadRef.current = load;
  const changeCheckpoint = async (clear: boolean) => {
    setCheckpointBusy(true);
    try {
      const response = await fetch("/api/checkpoint", {
        method: clear ? "DELETE" : "POST",
        headers: authHeaders,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not update the checkpoint.");
      if (!clear) {
        setSidebarMode("changes");
        setMobileView("diff");
        setMode("checkpoint");
      }
      setStatus(clear ? "Checkpoint cleared." : "Checkpoint saved.", true);
      void loadRef.current();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not update the checkpoint.");
    } finally {
      setCheckpointBusy(false);
    }
  };
  const changeStage = useCallback((path: string, action: "stage" | "unstage") => {
    const request = stagingQueue.current.then(async () => {
      setStatus(`${action === "stage" ? "Staging" : "Unstaging"} ${path}…`);
      try {
        const response = await fetch("/api/stage", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({ path, action }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not update staging.");
        setStatus(`${action === "stage" ? "Staged" : "Unstaged"} ${path}.`, true);
        setSelection(undefined);
        await loadRef.current();
        setRepoRevision(value => value + 1);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Could not update staging.");
      }
    });
    stagingQueue.current = request;
    return request;
  }, []);
  useEffect(() => {
    void load();
    return () => loadController.current?.abort();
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
  const { files: fileSummaries, fileNames, inlinePatches, totals } = useMemo(
    () => normalizeDiffPayload(data),
    [data],
  );
  const fileSummaryByName = useMemo(() => {
    const map = new Map<string, DiffFileSummary>();
    for (const summary of fileSummaries) map.set(summary.name, summary);
    return map;
  }, [fileSummaries]);
  const summaryCtxRef = useRef({
    fileSummaryByName,
    inlinePatches,
    loadedPatches,
    expandedFiles,
    viewed,
    mode,
    ignoreWhitespace,
  });
  summaryCtxRef.current = {
    fileSummaryByName,
    inlinePatches,
    loadedPatches,
    expandedFiles,
    viewed,
    mode,
    ignoreWhitespace,
  };
  const schedulePatches = useCallback(function schedule() {
    const pending = deferredPatchesRef.current;
    if (patchFrame.current !== undefined || !pending.size) return;
    patchFrame.current = requestAnimationFrame(() => {
      patchFrame.current = undefined;
      if (!pending.size) return;
      const batch: [string, { signature: string; patch: string }][] = [];
      for (const [name, entry] of pending) {
        pending.delete(name);
        if (summaryCtxRef.current.fileSummaryByName.get(name)?.signature === entry.signature) {
          batch.push([name, entry]);
          if (batch.length === 4) break;
        }
      }
      if (!batch.length) return;
      const scroller = layoutRef.current?.querySelector<HTMLElement>(".diff-content .code-scroll");
      if (!scrollingRef.current && scroller?.clientHeight) {
        const element = activeArticle(scroller.getElementsByTagName("article"), scroller.getBoundingClientRect().top + 40);
        if (element) patchAnchor.current = { element, top: element.getBoundingClientRect().top, scroller, scrollTop: scroller.scrollTop };
      }
      const updates = Object.fromEntries(batch);
      setLoadedPatches(current => ({ ...current, ...updates }));
      schedule();
    });
  }, []);
  useLayoutEffect(() => {
    const anchor = patchAnchor.current;
    patchAnchor.current = undefined;
    if (!anchor || scrollingRef.current || !anchor.element.isConnected || anchor.scroller.scrollTop !== anchor.scrollTop) return;
    const shift = anchor.element.getBoundingClientRect().top - anchor.top;
    if (Math.abs(shift) > 0.5) anchor.scroller.scrollTop += shift;
  }, [loadedPatches]);
  const requestFilePatch = useCallback((name: string, priority: PatchFetchPriority = "normal") => {
    const ctx = summaryCtxRef.current;
    if (ctx.inlinePatches[name] !== undefined) return;
    const summary = ctx.fileSummaryByName.get(name);
    if (!summary) return;
    const cached = ctx.loadedPatches[name];
    if (cached && cached.signature === summary.signature) return;
    const ready = deferredPatchesRef.current.get(name);
    if (ready?.signature === summary.signature) {
      if (priority === "high") {
        deferredPatchesRef.current.delete(name);
        setLoadedPatches(current => ({ ...current, [name]: ready }));
      }
      return;
    }
    setPatchErrors(current => {
      if (!(name in current)) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
    const key = `${ctx.mode}:${ctx.ignoreWhitespace ? 1 : 0}:${name}:${summary.signature}`;
    void patchCoordinatorRef.current?.request({
      key,
      mode: ctx.mode,
      ignoreWhitespace: ctx.ignoreWhitespace,
      path: summary.name,
      patch: summary.patch,
      untracked: summary.untracked,
      oldPath: summary.oldPath,
      signature: summary.signature,
    }, priority).then(
      patch => {
        const latest = summaryCtxRef.current;
        if (latest.mode !== ctx.mode || latest.ignoreWhitespace !== ctx.ignoreWhitespace
          || latest.fileSummaryByName.get(name)?.signature !== summary.signature) return;
        if (priority !== "high" || (scrollingRef.current && activeFileRef.current !== name)) {
          deferredPatchesRef.current.set(name, { signature: summary.signature, patch });
          schedulePatches();
          return;
        }
        deferredPatchesRef.current.delete(name);
        setLoadedPatches(current => {
          const existing = current[name];
          if (existing?.signature === summary.signature && existing.patch === patch) return current;
          return { ...current, [name]: { signature: summary.signature, patch } };
        });
      },
      error => {
        if ((error as { name?: string })?.name === "AbortError") return;
        setPatchErrors(current => ({
          ...current,
          [name]: error instanceof Error ? error.message : `Could not load diff for ${name}`,
        }));
      },
    );
  }, [schedulePatches]);
  const requestVisibleFilePatch = useCallback((name: string, priority: PatchFetchPriority = "high") => {
    const ctx = summaryCtxRef.current;
    if (ctx.viewed.has(name)) return;
    const summary = ctx.fileSummaryByName.get(name);
    if (!summary) return;
    const autoCollapsed = detectAutoCollapse({
      fileName: summary.name,
      added: summary.added,
      deleted: summary.deleted,
      patchBytes: summary.patchBytes,
    });
    if (autoCollapsed && !ctx.expandedFiles.has(name)) return;
    requestFilePatch(name, priority);
  }, [requestFilePatch]);
  useEffect(() => {
    if (!fileSummaries.length) return;
    const targetName = activeFile && fileSummaryByName.has(activeFile) ? activeFile : fileSummaries[0]?.name;
    if (targetName) requestVisibleFilePatch(targetName, "high");
  }, [activeFile, fileSummaries, fileSummaryByName, viewed, expandedFiles, requestVisibleFilePatch]);
  const fileNamesRef = useRef(fileNames);
  fileNamesRef.current = fileNames;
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
      requestVisibleFilePatch(path, "high");
    } else {
      showExplorer();
      setPendingFile(path);
    }
  }
  const scrollToDiffIndex = useCallback((index: number) => {
    if (index < 0) return;
    suppressScrollActiveRef.current = true;
    if (suppressScrollFrameRef.current !== null) {
      cancelAnimationFrame(suppressScrollFrameRef.current);
    }
    suppressScrollFrameRef.current = requestAnimationFrame(() => {
      suppressScrollActiveRef.current = false;
      suppressScrollFrameRef.current = null;
    });
    scrollArticleToTop(document.getElementById("f-" + encodeURIComponent(fileNamesRef.current[index])), virtualizerRef.current);
  }, []);
  const navigateFile = useCallback((event: React.MouseEvent<HTMLAnchorElement>, name: string) => {
    setActiveFile(name);
    setMobileView("diff");
    requestVisibleFilePatch(name, "high");
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      scrollToDiffIndex(fileNamesRef.current.indexOf(name));
    }
  }, [scrollToDiffIndex, requestVisibleFilePatch]);
  const toggleViewed = useCallback((name: string) => {
    setViewed(current => {
      const next = new Set(current);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }, [setViewed]);
  useEffect(() => () => {
    if (suppressScrollFrameRef.current !== null) {
      cancelAnimationFrame(suppressScrollFrameRef.current);
    }
  }, []);
  useLayoutEffect(() => {
    if (!pendingFile || sidebarMode !== "changes") return;
    const index = fileNames.indexOf(pendingFile);
    scrollToDiffIndex(index);
    setPendingFile(undefined);
  }, [pendingFile, sidebarMode, fileNames, scrollToDiffIndex]);
  const clearPendingFile = useCallback(() => setPendingFile(undefined), []);
  const jumpToFileOffset = useCallback((delta: 1 | -1) => {
    if (!visibleFiles.length) return;
    const currentName = activeFile && visibleFiles.some(file => file.name === activeFile)
      ? activeFile
      : visibleFiles[0].name;
    const currentIndex = visibleFiles.findIndex(file => file.name === currentName);
    const next = visibleFiles[Math.max(0, Math.min(visibleFiles.length - 1, currentIndex + delta))];
    if (!next) return;
    setSidebarMode("changes");
    setMobileView("diff");
    setActiveFile(next.name);
    requestVisibleFilePatch(next.name, "high");
    scrollToDiffIndex(next.index);
  }, [visibleFiles, activeFile, scrollToDiffIndex, requestVisibleFilePatch]);
  const toggleActiveFileViewed = useCallback(() => {
    if (!visibleFiles.length) return;
    const currentName = activeFile && visibleFiles.some(file => file.name === activeFile)
      ? activeFile
      : visibleFiles[0].name;
    const currentIndex = visibleFiles.findIndex(file => file.name === currentName);
    const willBeViewed = !viewed.has(currentName);
    const nextViewed = new Set(viewed);
    if (willBeViewed) nextViewed.add(currentName);
    else nextViewed.delete(currentName);
    setViewed(nextViewed);
    if (!willBeViewed) {
      setPendingFile(currentName);
      return;
    }
    for (let step = 1; step < visibleFiles.length; step++) {
      const candidate = visibleFiles[(currentIndex + step) % visibleFiles.length];
      if (!nextViewed.has(candidate.name)) {
        setActiveFile(candidate.name);
        setPendingFile(candidate.name);
        return;
      }
    }
  }, [visibleFiles, activeFile, viewed, setViewed]);
  const jumpToHunk = useCallback((direction: 1 | -1) => {
    const scroller = layoutRef.current?.querySelector<HTMLElement>(".diff-content .code-scroll");
    if (!scroller) return;
    const top = scroller.getBoundingClientRect().top;
    let target = direction * Infinity;
    for (const article of scroller.querySelectorAll("article[data-file]")) {
      const container = article.querySelector("diffs-container");
      const instance = container && diffInstances.get(container);
      const offsets = instance?.fileDiff?.hunks.flatMap(hunk => {
        const position = hunk.additionCount
          ? instance.getLinePosition(hunk.additionStart, "additions")
          : instance.getLinePosition(hunk.deletionStart, "deletions");
        return position ? [position.top] : [];
      });
      const origin = (offsets?.length && container ? container : article).getBoundingClientRect().top - top;
      for (const offset of offsets?.length ? offsets : [0]) {
        const distance = origin + offset;
        if (distance * direction > 4 && distance * direction < target * direction) target = distance;
      }
    }
    if (Number.isFinite(target)) scroller.scrollTop += target;
  }, []);
  const commands: QuickCommand[] = [
    { label: "Go to File", shortcut: `${fileShortcutLabel} / t`, run: () => setPicker("files") },
    { label: "View: Show Changes", run: () => { setSidebarMode("changes"); setMobileView("diff"); } },
    { label: "View: Show Explorer", run: () => { showExplorer(); setSidebarOpen(true); setMobileView("files"); } },
    { label: "View: Toggle Sidebar", run: () => setSidebarOpen(!sidebarOpen) },
    { label: "Settings: Open", run: () => { setSettingsTab("appearance"); setSidebarSettingsOpen(true); } },
    { label: "Settings: Diff Preferences", run: () => { setSettingsTab("diff"); setSidebarSettingsOpen(true); } },
    { label: "Theme: Choose Palette", shortcut: "Shift+T", run: () => setPicker("palettes") },
    ...(["dark", "light", "system"] as const).map(theme => ({ label: `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`, run: () => setThemePreference(theme) })),
    ...THEME_PALETTES.map(palette => ({ label: `Palette: ${palette.label}`, run: () => setPaletteId(palette.id) })),
    { label: "Diff: Automatic Layout", run: () => setDiffStylePreference("auto") },
    { label: "Diff: Unified View", run: () => setDiffStylePreference("unified") },
    { label: "Diff: Split View", run: () => setDiffStylePreference("split") },
    { label: wrapLines ? "Diff: Disable Line Wrap" : "Diff: Enable Line Wrap", run: () => setWrapLines(value => !value) },
    { label: ignoreWhitespace ? "Diff: Show Whitespace Changes" : "Diff: Ignore Whitespace Changes", run: () => setIgnoreWhitespace(value => !value) },
    { label: "Layout: Move Sidebar Left", run: () => setSidebarSide("left") },
    { label: "Layout: Move Sidebar Right", run: () => setSidebarSide("right") },
    { label: "Density: Comfortable", run: () => setDensity("comfortable") },
    { label: "Density: Compact", run: () => setDensity("compact") },
    { label: "Density: Automatic", run: () => setDensity("auto") },
    { label: "Changes: All", run: () => setMode("all") },
    { label: "Changes: Working Tree", run: () => setMode("working") },
    { label: "Changes: Staged", run: () => setMode("staged") },
    { label: "Changes: Since checkpoint", run: () => { setMode("checkpoint"); setSidebarMode("changes"); setMobileView("diff"); } },
    ...(!checkpointBusy ? [{ label: checkpointAction, run: () => void changeCheckpoint(false) }] : []),
    ...(!checkpointBusy && (checkpointAt || checkpointUnavailable) ? [
      { label: "Clear checkpoint", run: () => void changeCheckpoint(true) },
    ] : []),
    ...(sidebarMode === "changes" && visibleFiles.length > 0 ? [
      { label: "Review: Next Hunk", shortcut: "j", run: () => jumpToHunk(1) },
      { label: "Review: Previous Hunk", shortcut: "k", run: () => jumpToHunk(-1) },
      { label: "Review: Next Changed File", shortcut: "]", run: () => jumpToFileOffset(1) },
      { label: "Review: Previous Changed File", shortcut: "[", run: () => jumpToFileOffset(-1) },
      { label: "Review: Toggle File Viewed", shortcut: "v", run: () => toggleActiveFileViewed() },
    ] : []),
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
        if (event.shiftKey && key === "t") {
          event.preventDefault();
          setPicker("palettes");
        } else if (event.key === "t" || (event.key === "/" && sidebarMode !== "changes")) {
          event.preventDefault();
          setPicker("files");
        } else if (event.key === "?" || event.key === ">") {
          event.preventDefault();
          setPicker("commands");
        } else if (event.key === "s" && sidebarMode === "changes") {
          event.preventDefault();
          setDiffStylePreference(resolvedDiffStyle === "split" ? "unified" : "split");
        } else if (sidebarMode === "changes" && visibleFiles.length > 0 && !event.shiftKey) {
          if (["[", "]", "/"].includes(event.key)) {
            event.preventDefault();
            jumpToFileOffset(event.key === "[" ? -1 : 1);
          } else if (event.key === "j") {
            event.preventDefault();
            jumpToHunk(1);
          } else if (event.key === "k") {
            event.preventDefault();
            jumpToHunk(-1);
          } else if (event.key === "v") {
            event.preventDefault();
            toggleActiveFileViewed();
          }
        }
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [picker, sidebarMode, visibleFiles.length, jumpToFileOffset, jumpToHunk, toggleActiveFileViewed, resolvedDiffStyle]);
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
    setSelection({ id: crypto.randomUUID(), patch, range, context: selectionContext(patch, range) });
  }, []);
  const clearSelection = useCallback(() => setSelection(undefined), []);
  const unviewFile = useCallback((name: string) => {
    setViewed(current => {
      const next = new Set(current);
      next.delete(name);
      return next;
    });
    requestFilePatch(name, "high");
  }, [requestFilePatch, setViewed]);
  const expandCollapsedFile = useCallback((name: string) => {
    setExpandedFiles(current => {
      if (current.has(name)) return current;
      const next = new Set(current);
      next.add(name);
      return next;
    });
    requestFilePatch(name, "high");
  }, [requestFilePatch]);
  const diffMetrics = useMemo(() => ({
    ...DEFAULT_VIRTUAL_FILE_METRICS,
    lineHeight: density === "comfortable" ? 22 : 19,
  }), [density]);
  const diffStyle = useMemo(() => ({
    "--diffs-font-size": density === "comfortable" ? "14px" : "12px",
    "--diffs-line-height": `${diffMetrics.lineHeight}px`,
  } as React.CSSProperties), [density, diffMetrics.lineHeight]);
  const diffArticles = useMemo(() => fileSummaries.map((summary) => {
    const resolvedPatch = inlinePatches[summary.name]
      ?? (loadedPatches[summary.name]?.signature === summary.signature
        ? loadedPatches[summary.name].patch
        : undefined);
    return (
      <FileDiffArticle
        key={summary.name}
        fileName={summary.name}
        oldPath={summary.oldPath}
        oldSha={summary.oldSha}
        newSha={summary.newSha}
        patch={resolvedPatch}
        patchError={patchErrors[summary.name]}
        added={summary.added}
        deleted={summary.deleted}
        binary={summary.binary}
        patchBytes={summary.patchBytes}
        mode={mode}
        ignoreWhitespace={ignoreWhitespace}
        gitStatus={data?.statuses?.[summary.name] || "  "}
        onStage={changeStage}
        isViewed={viewed.has(summary.name)}
        isExpanded={expandedFiles.has(summary.name)}
        effectiveTheme={effectiveTheme}
        palette={activePalette}
        resolvedDiffStyle={resolvedDiffStyle}
        wrapLines={wrapLines}
        diffMetrics={diffMetrics}
        diffStyle={diffStyle}
        selectedRange={resolvedPatch && selection?.patch === resolvedPatch ? selection.range : null}
        draft={resolvedPatch && selection?.patch === resolvedPatch ? draft : undefined}
        selectedContext={resolvedPatch && selection?.patch === resolvedPatch ? selection.context : undefined}
        repoRoot={data?.root || ""}
        onUnview={unviewFile}
        onExpand={expandCollapsedFile}
        onNeedPatch={requestFilePatch}
        onSelectRange={choose}
        onClearSelection={clearSelection}
        onCopy={copy}
        onStatus={setStatus}
      />
    );
  }), [
    fileSummaries, inlinePatches, loadedPatches, patchErrors, mode, ignoreWhitespace, data, changeStage,
    viewed, expandedFiles, effectiveTheme, activePalette, resolvedDiffStyle, wrapLines, diffMetrics,
    diffStyle, selection, draft, unviewFile, expandCollapsedFile, requestFilePatch, choose, clearSelection, copy, setStatus,
  ]);
  const handleActiveScrollFrame = useCallback((scroller: HTMLElement) => {
    if (suppressScrollActiveRef.current) return;
    const articles = scroller.getElementsByTagName("article");
    const bounds = scroller.getBoundingClientRect();
    const current = activeArticle(articles, bounds.top + 40);
    const name = current?.dataset.file;
    if (name && name !== activeFileRef.current) {
      activeFileRef.current = name;
      React.startTransition(() => setActiveFile(name));
    }
  }, []);
  const handleScrollingChange = useCallback((moving: boolean) => {
    scrollingRef.current = moving;
  }, []);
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
        {sidebarMode === "changes" && <small className="review-progress">{fileNames.filter(name => viewed.has(name)).length} / {fileNames.length} viewed</small>}
        <div className={`repository-context ${stylex.props(styles.repositoryContext).className}`}>
          <strong className={`repository-name ${stylex.props(styles.repositoryName).className}`} title={data?.root}>
            {data?.root ? data.root.split(/[\\/]/).filter(Boolean).at(-1) || data.root : "Repository"}
          </strong>
          {data?.branch && <span className={`repository-branch ${stylex.props(styles.repositoryBranch).className}`} title={data.branch} aria-label={`Branch: ${data.branch}`}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="6" cy="4" r="2" /><circle cx="6" cy="16" r="2" /><circle cx="14" cy="5" r="2" /><path d="M6 6v8m8-7v2a4 4 0 0 1-4 4H6" /></svg>
            <span>{data.branch}</span>
          </span>}
        </div>
        <button
          type="button"
          className={`header-search ${stylex.props(styles.headerSearchButton).className}`}
          aria-label="Go to file"
          title={`Go to file (${fileShortcutLabel} or t)`}
          onClick={() => setPicker("files")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4.5 4.5" />
          </svg>
          <span>Go to file</span>
          <kbd className={stylex.props(styles.headerSearchShortcut).className}>{fileShortcutLabel}</kbd>
        </button>
        {checkpointAt && <CheckpointAge createdAt={checkpointAt} />}
        <button
          type="button"
          className={`header-icon-button ${stylex.props(styles.headerIconButton).className}`}
          aria-label={checkpointAction}
          title={checkpointAction}
          disabled={checkpointBusy}
          onClick={() => void changeCheckpoint(false)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 21V4m0 1h14l-3 4 3 4H5" />
          </svg>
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
                <path d={sidebarSide === "right" ? "M15 4v16" : "M9 4v16"} />
              </svg>
            </button>
            <nav className={`sidebar-modes ${stylex.props(styles.sidebarModes).className}`} aria-label="Sidebar view">
              <button className={`sidebar-mode-button ${stylex.props(styles.sidebarModeButton).className}`} title="Changes" aria-label="Changes" aria-pressed={sidebarMode === "changes"} onClick={() => setSidebarMode("changes")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 4 7l4 4M4 7h12M16 21l4-4-4-4m4 4H8" /></svg></button>
              <button className={`sidebar-mode-button ${stylex.props(styles.sidebarModeButton).className}`} title="Explorer" aria-label="Explorer" aria-pressed={sidebarMode === "explorer"} onClick={() => { setExplorerOpened(true); setSidebarMode("explorer"); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h10a2 2 0 0 1 2 2v12M4 7h8l4 4v10H4zM12 7v4h4" /></svg></button>
            </nav>
            <h3 hidden={sidebarMode !== "changes"} aria-label={mode === "checkpoint" ? `${fileSummaries.length} files changed since checkpoint` : undefined}>
              <span className={`sr-only ${stylex.props(styles.srOnly).className}`}>Changes</span> <span className={`file-count ${stylex.props(styles.fileCount).className}`}>{fileSummaries.length}</span>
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
          {visibleFiles.map(({ name }) => (
            <FileChangeRow
              key={name}
              name={name}
              isActive={(activeFile || fileNames[0]) === name}
              isViewed={viewed.has(name)}
              onNavigate={navigateFile}
              onToggleViewed={toggleViewed}
            />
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
        <SidebarResize side={sidebarSide} />
        <section
          hidden={sidebarMode !== "changes"}
          className={`diff-content ${stylex.props(styles.diffContent).className}`}
          style={{ "--diffs-surface": effectiveTheme === "light" ? activePalette.lightDiffBg : activePalette.darkDiffBg } as React.CSSProperties}
          aria-label="Diff viewer"
        >
          <Virtualizer config={DIFF_VIRTUALIZER_CONFIG} className={`code-scroll ${stylex.props(styles.codeScroll).className}`} contentClassName={stylex.props(styles.codeScrollContent).className}>
          <VirtualizerBridge
            virtualizerRef={virtualizerRef}
            onActiveScrollFrame={handleActiveScrollFrame}
            onScrollingChange={handleScrollingChange}
          />
          {loadError && <div className="diff-load-error" role="alert"><span>{loadError}</span><button type="button" onClick={() => void load()}>Retry</button></div>}
          <details className={`review-notes ${stylex.props(styles.reviewNotes).className}`}>
            <summary>Review notes ({comments.length + Object.values(notes).filter(note => note.body.trim()).length})</summary>
            {Object.values(notes).some(note => note.queued && note.body.trim()) && <button type="button" onClick={() => void copy(
              reviewBatchMarkdown(data?.root || "", Object.values(notes)),
            )}>Copy review batch</button>}
            {Object.values(notes).map(note => (
              <div key={note.id} className="review-batch-note">
                <label>
                  {note.context.filename} · {note.context.side} lines {note.context.start}–{note.context.end}
                  <textarea value={note.body} onChange={event => updateNote({ ...note, body: event.target.value })} />
                </label>
                {!note.queued && <button type="button" disabled={!note.body.trim()} onClick={() => {
                  updateNote({ ...note, queued: true });
                  if (note.id === selection?.id) setSelection(undefined);
                }}>Queue comment</button>}
                <button type="button" onClick={() => {
                  setNotes(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== note.id)));
                  if (note.id === selection?.id) setSelection(undefined);
                }}>Remove</button>
              </div>
            ))}
            {comments.map((c) => (
              <p key={c.id}>
                {c.file} {c.range}: {c.body}
              </p>
            ))}
          </details>
          {!data ? (
            !loadError && <div className="file-loading"><LoadingStatus label="Loading changes" /></div>
          ) : fileSummaries.length ? (
            diffArticles
          ) : (
            <div className={`empty-state ${stylex.props(styles.emptyState).className}`}>
              <div className={`empty-icon ${stylex.props(styles.emptyIcon).className}`}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m8 12 3 3 5-6" />
                  <rect x="3" y="3" width="18" height="18" rx="5" />
                </svg>
              </div>
              <h1>{mode === "checkpoint" && !checkpointAt
                ? checkpointUnavailable ? "Checkpoint unavailable" : "No checkpoint on this branch"
                : "All caught up"}</h1>
              <p>
                {mode === "checkpoint"
                  ? checkpointAt ? "No changes since the checkpoint." : "Create a checkpoint to compare future edits."
                  : mode === "staged"
                    ? "No staged changes to review."
                    : mode === "working"
                      ? "No working tree changes to review."
                      : "Your working tree is clean."}
              </p>
              {mode !== "checkpoint" && <small>
                Edit a file{mode === "staged" ? " and stage it" : ""} to see changes here.
              </small>}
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
              repoRoot={data?.root || ""}
              active={sidebarMode === "explorer"}
              theme={effectiveTheme}
              palette={activePalette}
              repoRevision={repoRevision}
              pendingFile={sidebarMode === "explorer" ? pendingFile : undefined}
              onPendingFileHandled={clearPendingFile}
              onSelect={showDiffMobile}
            />
          </Suspense>
        )}
      </main>
      {picker && (
        <QuickSwitcher key={picker} mode={picker} token={token} repoRevision={repoRevision} changedFiles={fileNames} commands={picker === "palettes" ? THEME_PALETTES.map(palette => ({ label: palette.label, shortcut: palette.id === paletteId ? "Current" : undefined, run: () => setPaletteId(palette.id) })) : commands} onFile={openQuickFile} onClose={() => setPicker(null)} />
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
            <p>Changes apply immediately and are saved on this device.</p>
          </div>
          <button className={`settings-close ${stylex.props(styles.settingsClose).className}`} aria-label="Close settings" onClick={() => setSidebarSettingsOpen(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div className={`settings-dialog-body ${stylex.props(styles.settingsDialogBody).className}`}>
          <nav className={`settings-nav ${stylex.props(styles.settingsNav).className}`} role="tablist" aria-label="Settings sections"
            onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? "appearance" : event.key === "End" ? "diff" : settingsTab === "appearance" ? "diff" : "appearance";
              setSettingsTab(next);
              event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${next}`)?.focus();
            }}>
            <button
              type="button"
              className={`settings-nav-item${settingsTab === "appearance" ? " selected" : ""} ${stylex.props(styles.settingsNavItem, settingsTab === "appearance" && styles.settingsNavItemSelected).className}`}
              role="tab"
              id="settings-tab-appearance"
              aria-controls="settings-panel-appearance"
              aria-selected={settingsTab === "appearance"}
              tabIndex={settingsTab === "appearance" ? 0 : -1}
              onClick={() => setSettingsTab("appearance")}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>
              Appearance
            </button>
            <button
              type="button"
              className={`settings-nav-item${settingsTab === "diff" ? " selected" : ""} ${stylex.props(styles.settingsNavItem, settingsTab === "diff" && styles.settingsNavItemSelected).className}`}
              role="tab"
              id="settings-tab-diff"
              aria-controls="settings-panel-diff"
              aria-selected={settingsTab === "diff"}
              tabIndex={settingsTab === "diff" ? 0 : -1}
              onClick={() => setSettingsTab("diff")}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 4 7l4 4M4 7h12M16 21l4-4-4-4m4 4H8" /></svg>
              Diff
            </button>
          </nav>
          <section hidden={settingsTab !== "appearance"} id="settings-panel-appearance" role="tabpanel" aria-labelledby="settings-tab-appearance" className={`settings-content ${stylex.props(styles.settingsContent).className}`} aria-label="Appearance settings">
            <section className="appearance-setting compact-setting" aria-labelledby="settings-theme-title">
              <h4 id="settings-theme-title">Color mode</h4>
              <p>Use a light, dark, or system appearance.</p>
              <div className={`theme-choices ${stylex.props(styles.themeChoices).className}`} role="radiogroup" aria-label="Color theme">
                {(["system", "light", "dark"] as const).map(theme => (
                  <label className={`theme-choice ${stylex.props(styles.themeChoice, themePreference === theme && styles.settingsChoiceSelected).className}${themePreference === theme ? " selected" : ""}`} key={theme}>
                    <input type="radio" name="color-theme" value={theme} checked={themePreference === theme} onChange={() => setThemePreference(theme)} />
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
            <section className="appearance-setting" aria-labelledby="settings-palette-title">
              <h4 id="settings-palette-title">Color palette</h4>
              <p>Workspace and code colors. Switch quickly with Shift+T.</p>
              <div className={stylex.props(styles.paletteChoices).className} role="radiogroup" aria-label="Color palette">
                {THEME_PALETTES.map(palette => (
                  <label className={`palette-choice ${stylex.props(styles.densityChoice, styles.paletteChoice, paletteId === palette.id && styles.settingsChoiceSelected).className}${paletteId === palette.id ? " selected" : ""}`} key={palette.id}>
                    <input type="radio" name="color-palette" value={palette.id} checked={paletteId === palette.id} onChange={() => setPaletteId(palette.id)} />
                    <svg className={stylex.props(styles.palettePreview).className} viewBox="0 0 180 64" preserveAspectRatio="none" aria-hidden="true" style={{ background: effectiveTheme === "light" ? palette.lightSwatchBg : palette.darkSwatchBg }}>
                      <path d="M42 0v64M0 12h180" stroke={palette.accentSwatch} strokeOpacity=".25" />
                      <path d="M8 22h23M8 30h18M8 38h21" stroke={palette.accentSwatch} strokeOpacity=".45" strokeWidth="3" />
                      <path d="M53 23h38M60 33h56M60 43h32M53 53h8" stroke={palette.accentSwatch} strokeWidth="3" />
                    </svg>
                    <span className={stylex.props(styles.paletteChoiceLeading).className}>
                      <span>
                      <span className={stylex.props(styles.themeChoiceLabel).className}>{palette.label}</span>
                      <small className={stylex.props(styles.paletteDescription).className}>{palette.description}</small>
                      </span>
                    <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                      {paletteId === palette.id && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                    </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
            <section className="appearance-setting compact-setting" aria-labelledby="settings-density-title">
              <h4 id="settings-density-title">Display density</h4>
              <p>Automatic adapts spacing to the window.</p>
              <div className={stylex.props(styles.densityChoices).className} role="radiogroup" aria-label="Display density">
                {(["auto", "comfortable", "compact"] as const).map(option => (
                  <label className={`density-choice ${stylex.props(styles.densityChoice, densityPreference === option && styles.settingsChoiceSelected).className}${densityPreference === option ? " selected" : ""}`} key={option}>
                    <input type="radio" name="display-density" value={option} checked={densityPreference === option} onChange={() => setDensity(option)} />
                    <span className={stylex.props(styles.themeChoiceLabel).className}>{option === "auto" ? "Automatic" : option[0].toUpperCase() + option.slice(1)}</span>
                    <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                      {densityPreference === option && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                    </span>
                  </label>
                ))}
              </div>
            </section>
            <section className="appearance-setting compact-setting" aria-labelledby="settings-sidebar-title">
              <h4 id="settings-sidebar-title">Sidebar</h4>
              <p>Choose where the review sidebar appears.</p>
              <div className={`layout-choices ${stylex.props(styles.layoutChoices).className}`} role="radiogroup" aria-label="Sidebar position">
                {(["left", "right"] as const).map(side => (
                  <label className={`layout-choice ${stylex.props(styles.layoutChoice, sidebarSide === side && styles.settingsChoiceSelected).className}${sidebarSide === side ? " selected" : ""}`} key={side}>
                    <input
                      type="radio"
                      name="sidebar-position"
                      value={side}
                      checked={sidebarSide === side}
                      onChange={() => setSidebarSide(side)}
                    />
                    <span className={`layout-choice-heading ${stylex.props(styles.layoutChoiceHeading).className}`}>
                      <span className={`layout-choice-label ${stylex.props(styles.layoutChoiceLabel).className}`}>{side === "left" ? "Left" : "Right"}</span>
                      <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                        {sidebarSide === side && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
          </section>
          <section hidden={settingsTab !== "diff"} id="settings-panel-diff" role="tabpanel" aria-labelledby="settings-tab-diff" className={`settings-content ${stylex.props(styles.settingsContent).className}`} aria-label="Diff settings">
            <section className="appearance-setting compact-setting" aria-labelledby="settings-diff-style-title">
              <h4 id="settings-diff-style-title">Diff layout</h4>
              <p>Automatic uses split view when there is room.</p>
              <div className={stylex.props(styles.densityChoices).className} role="radiogroup" aria-label="Diff layout">
                {(["auto", "unified", "split"] as const).map(option => (
                  <label className={`diff-style-choice ${stylex.props(styles.densityChoice, diffStylePreference === option && styles.settingsChoiceSelected).className}${diffStylePreference === option ? " selected" : ""}`} key={option}>
                    <input type="radio" name="diff-layout" value={option} checked={diffStylePreference === option} onChange={() => setDiffStylePreference(option)} />
                    <span className={stylex.props(styles.themeChoiceLabel).className}>
                      {option === "auto" ? "Automatic" : option[0].toUpperCase() + option.slice(1)}
                    </span>
                    <span className={`layout-choice-radio ${stylex.props(styles.layoutChoiceRadio).className}`} aria-hidden="true">
                      {diffStylePreference === option && <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>}
                    </span>
                  </label>
                ))}
              </div>
            </section>
            <section className="appearance-setting" aria-labelledby="settings-reading-title">
              <h4 id="settings-reading-title">Code reading</h4>
              <p>Control how diff lines and whitespace changes are rendered.</p>
              <div className={stylex.props(styles.toggleList).className}>
                <label className={`toggle-card ${stylex.props(styles.toggleCard).className}${wrapLines ? " selected" : ""}`}>
                  <input type="checkbox" checked={wrapLines} onChange={e => setWrapLines(e.target.checked)} />
                  <span className={stylex.props(styles.toggleCopy).className}>
                    <span className={stylex.props(styles.themeChoiceLabel).className}>Wrap long lines</span>
                    <span className={stylex.props(styles.toggleDescription).className}>Wrap overflowing diff lines instead of scrolling horizontally.</span>
                  </span>
                  <span className={`toggle-switch ${stylex.props(styles.toggleSwitch, wrapLines && styles.toggleSwitchOn).className}`} aria-hidden="true">
                    <span className={`toggle-thumb ${stylex.props(styles.toggleThumb, wrapLines && styles.toggleThumbOn).className}`} />
                  </span>
                </label>
                <label className={`toggle-card ${stylex.props(styles.toggleCard).className}${ignoreWhitespace ? " selected" : ""}`}>
                  <input type="checkbox" checked={ignoreWhitespace} onChange={e => setIgnoreWhitespace(e.target.checked)} />
                  <span className={stylex.props(styles.toggleCopy).className}>
                    <span className={stylex.props(styles.themeChoiceLabel).className}>Ignore whitespace</span>
                    <span className={stylex.props(styles.toggleDescription).className}>Hide indentation and spacing-only edits from the diff.</span>
                  </span>
                  <span className={`toggle-switch ${stylex.props(styles.toggleSwitch, ignoreWhitespace && styles.toggleSwitchOn).className}`} aria-hidden="true">
                    <span className={`toggle-thumb ${stylex.props(styles.toggleThumb, ignoreWhitespace && styles.toggleThumbOn).className}`} />
                  </span>
                </label>
              </div>
            </section>
            <section className="appearance-setting" aria-labelledby="settings-shortcuts-title">
              <h4 id="settings-shortcuts-title">Review shortcuts</h4>
              <p>Single-key navigation while reviewing changes.</p>
              <div className={stylex.props(styles.shortcutList).className}>
                <div className={`shortcut-row ${stylex.props(styles.shortcutRow).className}`}>
                  <span>Choose color palette</span>
                  <span className={stylex.props(styles.shortcutKeys).className}><kbd>Shift</kbd><kbd>T</kbd></span>
                </div>
                <div className={`shortcut-row ${stylex.props(styles.shortcutRow).className}`}>
                  <span>Next / previous hunk</span>
                  <span className={stylex.props(styles.shortcutKeys).className}><kbd>j</kbd><kbd>k</kbd></span>
                </div>
                <div className={`shortcut-row ${stylex.props(styles.shortcutRow).className}`}>
                  <span>Toggle viewed and jump to next</span>
                  <span className={stylex.props(styles.shortcutKeys).className}><kbd>v</kbd></span>
                </div>
                <div className={`shortcut-row ${stylex.props(styles.shortcutRow).className}`}>
                  <span>Go to file / Command palette</span>
                  <span className={stylex.props(styles.shortcutKeys).className}><kbd>t</kbd><kbd>?</kbd></span>
                </div>
              </div>
            </section>
          </section>
        </div>
      </dialog>
      {status && (
        <div className={`status ${stylex.props(styles.status).className}`}>
          <div className="status-heading">
            <span role="status">{status}</span>
            <button type="button" className="status-dismiss" aria-label="Dismiss notification" title="Dismiss notification" onClick={() => {
              setStatus("");
              setCopyFallback("");
            }}>
              <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m5 5 8 8m0-8-8 8" /></svg>
            </button>
          </div>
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
const app = <App />;
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    {typeof Worker === "undefined" ? app : (
      <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={workerHighlighterOptions}>
        {app}
      </WorkerPoolContextProvider>
    )}
  </ErrorBoundary>,
);
