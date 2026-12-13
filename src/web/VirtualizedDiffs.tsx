import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import * as PierreDiffs from "@pierre/diffs";
import * as PierreDiffsReact from "@pierre/diffs/react";
import type {
  DiffLineAnnotation,
  FileContents,
  FileDiffMetadata,
  LineAnnotation,
  SelectedLineRange,
  VirtualFileMetrics,
  Virtualizer as DiffVirtualizer,
} from "@pierre/diffs";
import type {
  FileDiffProps,
  FileProps,
} from "@pierre/diffs/react";
import { parsePatchWithCacheKey } from "./parsePatch";

export { parsePatchWithCacheKey };

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function useResolvedVirtualizer(containerRef: React.MutableRefObject<HTMLElement | null>): {
  getVirtualizer: (node: HTMLElement) => DiffVirtualizer;
  cleanupFallback: () => void;
} {
  const contextVirtualizer = PierreDiffsReact.useVirtualizer?.();
  const fallbackRef = useRef<DiffVirtualizer | null>(null);

  const getVirtualizer = useCallback((node: HTMLElement): DiffVirtualizer => {
    if (contextVirtualizer) return contextVirtualizer;
    if (!fallbackRef.current) {
      const instance = new PierreDiffs.Virtualizer();
      const scrollRoot = node.closest<HTMLElement>(".code-scroll") ?? document;
      instance.setup(scrollRoot);
      fallbackRef.current = instance;
    }
    return fallbackRef.current;
  }, [contextVirtualizer]);

  const cleanupFallback = useCallback(() => {
    if (fallbackRef.current) {
      fallbackRef.current.cleanUp();
      fallbackRef.current = null;
    }
    containerRef.current = null;
  }, [containerRef]);

  return { getVirtualizer, cleanupFallback };
}

export type VirtualizedFileViewProps<LAnnotation = undefined> = Omit<
  FileProps<LAnnotation, undefined>,
  "edit" | "editorOptions" | "editStateKey" | "onEditChange" | "onEditComplete" | "renderSearchPanel"
> & {
  file: FileContents;
  metrics?: Partial<VirtualFileMetrics>;
};

export function VirtualizedFile<LAnnotation = undefined>({
  file,
  options,
  metrics,
  lineAnnotations,
  selectedLines,
  className,
  style,
  prerenderedHTML,
  renderAnnotation,
  renderCustomHeader,
  renderHeaderPrefix,
  renderHeaderFilenameSuffix,
  renderHeaderMetadata,
  renderGutterUtility,
  disableWorkerPool = false,
}: VirtualizedFileViewProps<LAnnotation>) {
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);
  const poolManager = PierreDiffsReact.useWorkerPool?.();
  const containerRef = useRef<HTMLElement | null>(null);
  const instanceRef = useRef<PierreDiffs.VirtualizedFile<LAnnotation> | null>(null);
  const { getVirtualizer, cleanupFallback } = useResolvedVirtualizer(containerRef);
  const controlledSelection = selectedLines !== undefined;
  const noop = PierreDiffsReact.noopRender;

  const mergedOptions = useMemo(() => ({
    ...options,
    controlledSelection,
    renderCustomHeader: renderCustomHeader != null ? noop : options?.renderCustomHeader,
    renderGutterUtility: renderGutterUtility != null ? noop : options?.renderGutterUtility,
  }), [options, controlledSelection, renderCustomHeader, renderGutterUtility, noop]);

  const latestRef = useRef({
    file,
    mergedOptions,
    metrics,
    lineAnnotations,
    prerenderedHTML,
    disableWorkerPool,
    poolManager,
  });
  latestRef.current = {
    file,
    mergedOptions,
    metrics,
    lineAnnotations,
    prerenderedHTML,
    disableWorkerPool,
    poolManager,
  };

  const ref = useCallback((node: HTMLElement | null) => {
    if (node != null) {
      containerRef.current = node;
      if (typeof PierreDiffs.VirtualizedFile !== "function") return;
      const current = latestRef.current;
      const virtualizer = getVirtualizer(node);
      const instance = new PierreDiffs.VirtualizedFile<LAnnotation>(
        current.mergedOptions,
        virtualizer,
        current.metrics as VirtualFileMetrics | undefined,
        !current.disableWorkerPool ? current.poolManager : undefined,
        forceUpdate,
      );
      instanceRef.current = instance;
      instance.hydrate({
        file: current.file,
        fileContainer: node,
        lineAnnotations: current.lineAnnotations,
        prerenderedHTML: current.prerenderedHTML,
      });
    } else {
      instanceRef.current?.cleanUp();
      instanceRef.current = null;
      cleanupFallback();
    }
  }, [getVirtualizer, cleanupFallback]);

  useIsomorphicLayoutEffect(() => {
    const instance = instanceRef.current;
    if (!instance) return;
    if (metrics) instance.setMetrics(metrics);
    const forceRender = typeof PierreDiffs.areOptionsEqual === "function"
      ? !PierreDiffs.areOptionsEqual(instance.options, mergedOptions)
      : true;
    instance.setOptions(mergedOptions);
    instance.render({
      file,
      lineAnnotations,
      forceRender,
    });
    if (selectedLines !== undefined) {
      instance.setSelectedLines(selectedLines as SelectedLineRange | null);
    }
  });

  const getHoveredLine = useCallback(() => instanceRef.current?.getHoveredLine(), []);
  const getAnnotationSlotName = useCallback(
    (annotation: LineAnnotation<LAnnotation>) =>
      instanceRef.current?.getAnnotationSlotName(annotation)
      ?? PierreDiffs.getLineAnnotationName?.(annotation)
      ?? `annotation-${annotation.lineNumber}`,
    [],
  );

  const internalInstance = instanceRef.current as unknown as {
    __getNextRenderData?: (input: {
      file: FileContents;
      lineAnnotations?: LineAnnotation<LAnnotation>[];
    }) => { file: FileContents; lineAnnotations: LineAnnotation<LAnnotation>[] } | undefined;
  } | null;
  const renderData = internalInstance?.__getNextRenderData?.({ file, lineAnnotations }) ?? {
    file,
    lineAnnotations: lineAnnotations ?? (PierreDiffs.EMPTY_LINE_ANNOTATIONS as LineAnnotation<LAnnotation>[]) ?? [],
  };

  const children = typeof PierreDiffsReact.renderFileChildren === "function"
    ? PierreDiffsReact.renderFileChildren({
        file: renderData.file,
        renderAnnotation,
        renderCustomHeader,
        renderHeaderPrefix,
        renderHeaderFilenameSuffix,
        renderHeaderMetadata,
        renderGutterUtility,
        lineAnnotations: renderData.lineAnnotations,
        getHoveredLine,
        getAnnotationSlotName,
      })
    : null;

  const TagName = (PierreDiffs.DIFFS_TAG_NAME ?? "diffs-container") as unknown as React.ElementType;
  const content = typeof PierreDiffsReact.templateRender === "function"
    ? PierreDiffsReact.templateRender(children, prerenderedHTML)
    : children;

  return (
    <TagName ref={ref} className={className} style={style}>
      {content}
    </TagName>
  );
}

export const diffHunkOffsets = new WeakMap<Element, () => number[]>();

export type VirtualizedFileDiffViewProps<LAnnotation = undefined> = Omit<
  FileDiffProps<LAnnotation, undefined>,
  "fileDiff" | "edit" | "editorOptions" | "editStateKey" | "onEditChange" | "onEditComplete" | "renderSearchPanel"
> & {
  fileDiff?: FileDiffMetadata;
  patch?: string;
  cacheKey?: string;
  metrics?: Partial<VirtualFileMetrics>;
};

export function VirtualizedFileDiff<LAnnotation = undefined>({
  fileDiff: providedFileDiff,
  patch,
  cacheKey,
  options,
  metrics,
  lineAnnotations,
  selectedLines,
  className,
  style,
  prerenderedHTML,
  renderAnnotation,
  renderCustomHeader,
  renderHeaderPrefix,
  renderHeaderFilenameSuffix,
  renderHeaderMetadata,
  renderGutterUtility,
  disableWorkerPool = false,
}: VirtualizedFileDiffViewProps<LAnnotation>) {
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);
  const poolManager = PierreDiffsReact.useWorkerPool?.();
  const containerRef = useRef<HTMLElement | null>(null);
  const instanceRef = useRef<PierreDiffs.VirtualizedFileDiff<LAnnotation> | null>(null);
  const { getVirtualizer, cleanupFallback } = useResolvedVirtualizer(containerRef);
  const controlledSelection = selectedLines !== undefined;
  const noop = PierreDiffsReact.noopRender;

  const fileDiff = useMemo(() => {
    if (providedFileDiff) return providedFileDiff;
    return parsePatchWithCacheKey(patch || "", cacheKey);
  }, [providedFileDiff, patch, cacheKey]);

  const mergedOptions = useMemo(() => ({
    ...options,
    controlledSelection,
    renderCustomHeader: renderCustomHeader != null ? noop : options?.renderCustomHeader,
    renderGutterUtility: renderGutterUtility != null ? noop : options?.renderGutterUtility,
  }), [options, controlledSelection, renderCustomHeader, renderGutterUtility, noop]);

  const latestRef = useRef({
    fileDiff,
    mergedOptions,
    metrics,
    lineAnnotations,
    prerenderedHTML,
    disableWorkerPool,
    poolManager,
  });
  latestRef.current = {
    fileDiff,
    mergedOptions,
    metrics,
    lineAnnotations,
    prerenderedHTML,
    disableWorkerPool,
    poolManager,
  };

  const ref = useCallback((node: HTMLElement | null) => {
    if (node != null) {
      containerRef.current = node;
      if (typeof PierreDiffs.VirtualizedFileDiff !== "function") return;
      const current = latestRef.current;
      const virtualizer = getVirtualizer(node);
      const instance = new PierreDiffs.VirtualizedFileDiff<LAnnotation>(
        current.mergedOptions,
        virtualizer,
        current.metrics,
        !current.disableWorkerPool ? current.poolManager : undefined,
        forceUpdate,
      );
      instanceRef.current = instance;
      diffHunkOffsets.set(node, () => latestRef.current.fileDiff.hunks.flatMap(hunk => {
        const position = hunk.additionCount
          ? instance.getLinePosition(hunk.additionStart, "additions")
          : instance.getLinePosition(hunk.deletionStart, "deletions");
        return position ? [position.top] : [];
      }));
      instance.hydrate({
        fileDiff: current.fileDiff,
        fileContainer: node,
        lineAnnotations: current.lineAnnotations,
        prerenderedHTML: current.prerenderedHTML,
      });
    } else {
      if (containerRef.current) diffHunkOffsets.delete(containerRef.current);
      instanceRef.current?.cleanUp();
      instanceRef.current = null;
      cleanupFallback();
    }
  }, [getVirtualizer, cleanupFallback]);

  useIsomorphicLayoutEffect(() => {
    const instance = instanceRef.current;
    if (!instance) return;
    if (metrics) instance.setMetrics(metrics);
    const forceRender = typeof PierreDiffs.areOptionsEqual === "function"
      ? !PierreDiffs.areOptionsEqual(instance.options, mergedOptions)
      : true;
    instance.setOptions(mergedOptions);
    instance.render({
      forceRender,
      fileDiff,
      lineAnnotations,
    });
    if (selectedLines !== undefined) {
      instance.setSelectedLines(selectedLines as SelectedLineRange | null);
    }
  });

  const getHoveredLine = useCallback(() => instanceRef.current?.getHoveredLine(), []);
  const getAnnotationSlotName = useCallback(
    (annotation: DiffLineAnnotation<LAnnotation>) =>
      instanceRef.current?.getAnnotationSlotName(annotation)
      ?? PierreDiffs.getLineAnnotationName?.(annotation)
      ?? `annotation-${annotation.side}-${annotation.lineNumber}`,
    [],
  );

  const internalInstance = instanceRef.current as unknown as {
    __getNextRenderData?: (input: {
      fileDiff: FileDiffMetadata;
      lineAnnotations?: DiffLineAnnotation<LAnnotation>[];
    }) => { fileDiff: FileDiffMetadata; lineAnnotations: DiffLineAnnotation<LAnnotation>[] } | undefined;
  } | null;
  const renderData = internalInstance?.__getNextRenderData?.({ fileDiff, lineAnnotations }) ?? {
    fileDiff,
    lineAnnotations: lineAnnotations ?? (PierreDiffs.EMPTY_LINE_ANNOTATIONS as DiffLineAnnotation<LAnnotation>[]) ?? [],
  };

  const children = typeof PierreDiffsReact.renderDiffChildren === "function"
    ? PierreDiffsReact.renderDiffChildren({
        fileDiff: renderData.fileDiff,
        renderCustomHeader,
        renderHeaderPrefix,
        renderHeaderFilenameSuffix,
        renderHeaderMetadata,
        renderAnnotation,
        renderGutterUtility,
        lineAnnotations: renderData.lineAnnotations,
        getHoveredLine,
        getAnnotationSlotName,
      })
    : null;

  const TagName = (PierreDiffs.DIFFS_TAG_NAME ?? "diffs-container") as unknown as React.ElementType;
  const content = typeof PierreDiffsReact.templateRender === "function"
    ? PierreDiffsReact.templateRender(children, prerenderedHTML)
    : children;

  return (
    <TagName ref={ref} className={className} style={style}>
      {content}
    </TagName>
  );
}
