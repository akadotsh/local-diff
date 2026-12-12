import React, { useEffect, useMemo, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { styles } from "./styles";
import { quickMatchPrepared } from "./quickMatch";
import { fetchRepoListing, type RepoListing } from "./repoFiles";
import { LoadingStatus } from "./LoadingStatus";

export type QuickCommand = { label: string; shortcut?: string; status?: string; run: () => void };

const MAX_RESULTS = 100;

export function QuickSwitcher({ mode, token, repoRevision, changedFiles, commands, onFile, onClose }: {
  mode: "files" | "commands" | "palettes";
  token: string;
  repoRevision: number;
  changedFiles: string[];
  commands: QuickCommand[];
  onFile: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [listing, setListing] = useState<RepoListing>();
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    element?.showModal();
    input.current?.focus();
    return () => {
      element?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  useEffect(() => {
    if (mode !== "files") return;
    let cancelled = false;
    void fetchRepoListing(token, repoRevision)
      .then(data => { if (!cancelled) setListing(data); })
      .catch(error => { if (!cancelled) setError(error.message); });
    return () => { cancelled = true; };
  }, [mode, token, repoRevision]);
  const preparedEntries = useMemo(() => {
    const entries: QuickCommand[] = mode !== "files" ? commands : (() => {
      const changed = new Set(changedFiles);
      const list: QuickCommand[] = [];
      for (const path of changed) {
        list.push({
          label: path,
          status: listing?.statuses[path]?.trim() || "M",
          run: () => onFile(path),
        });
      }
      if (listing) {
        for (const path of listing.paths) {
          if (changed.has(path)) continue;
          list.push({
            label: path,
            status: listing.statuses[path]?.trim() || undefined,
            run: () => onFile(path),
          });
        }
      }
      return list;
    })();
    return entries.map(item => {
      const lower = item.label.toLowerCase();
      return { item, lower, baseStart: lower.lastIndexOf("/") + 1 };
    });
  }, [mode, commands, changedFiles, listing, onFile]);
  const items = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return preparedEntries.slice(0, MAX_RESULTS).map(entry => entry.item);
    // Keep only the top MAX_RESULTS matches in sorted order without sorting the entire repo.
    const top: { item: QuickCommand; score: number }[] = [];
    for (let i = 0; i < preparedEntries.length; i++) {
      const entry = preparedEntries[i];
      const score = quickMatchPrepared(entry.lower, entry.baseStart, needle);
      if (!Number.isFinite(score)) continue;
      if (top.length === MAX_RESULTS && score >= top[MAX_RESULTS - 1].score) continue;
      let insertAt = top.length;
      while (insertAt > 0 && top[insertAt - 1].score > score) insertAt--;
      top.splice(insertAt, 0, { item: entry.item, score });
      if (top.length > MAX_RESULTS) top.pop();
    }
    return top.map(result => result.item);
  }, [preparedEntries, query]);
  const index = Math.min(selected, Math.max(0, items.length - 1));
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  function choose(item: QuickCommand) {
    dialog.current?.close();
    onClose();
    item.run();
  }
  function dismiss() {
    dialog.current?.close();
    onClose();
  }
  return <dialog ref={dialog} className={`quick-switcher ${stylex.props(styles.quickSwitcher).className}`} aria-label={mode === "files" ? "Go to file" : mode === "palettes" ? "Choose color palette" : "Command palette"}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <form className={stylex.props(styles.quickInputRow).className} onSubmit={event => {
      event.preventDefault();
      if (items[index]) choose(items[index]);
    }}>
      <svg className="quick-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      <input ref={input} type="search" role="combobox" aria-label={mode === "files" ? "Find a file" : mode === "palettes" ? "Find a color palette" : "Find a command"}
        aria-autocomplete="list" aria-expanded="true" aria-controls="quick-results"
        aria-activedescendant={items[index] ? `quick-result-${index}` : undefined}
        placeholder={mode === "files" ? "Search files by name or path…" : mode === "palettes" ? "Search color palettes…" : "Search commands…"} value={query}
        onChange={event => { setQuery(event.target.value); setSelected(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            dismiss();
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setSelected(items.length ? (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length : 0);
          }
        }} />
      <button type="button" aria-label="Close picker" onClick={dismiss}><kbd>esc</kbd></button>
    </form>
    <div className="quick-section-label"><span aria-hidden="true">{mode === "files" ? "Files" : mode === "palettes" ? "Color palettes" : "Commands"}</span>{mode === "files" && !listing && !error ? <LoadingStatus label="Loading repository files" /> : items.length === 100 && <span>Top 100 matches</span>}</div>
    <div id="quick-results" role="listbox" aria-label={mode === "files" ? "Files" : mode === "palettes" ? "Color palettes" : "Commands"} className={stylex.props(styles.quickResults).className}>
      {items.map((item, itemIndex) => <div key={item.label} id={`quick-result-${itemIndex}`} role="option" aria-label={item.label} aria-selected={itemIndex === index} title={item.label}
        className="quick-result" onMouseMove={() => setSelected(itemIndex)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
        <svg className="quick-file-icon" viewBox="0 0 24 24" aria-hidden="true">{mode === "files" ? <path d="M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9zm0 0v6h6" /> : <path d="m7 7 5 5-5 5m7 0h4" />}</svg>
        <span className="quick-result-label">
          <span className="quick-result-name">{mode === "files" ? item.label.split("/").at(-1) : item.label}</span>
          {mode === "files" && item.label.includes("/") && <span className="quick-result-directory">{item.label.slice(0, item.label.lastIndexOf("/"))}</span>}
        </span>
        {item.status && <small className="quick-git-status" data-status={item.status} aria-label={`Git status: ${item.status}`}>{item.status}</small>}
        {item.shortcut && <small className="quick-command-shortcut">{item.shortcut}</small>}
        <span className="quick-confirm" aria-hidden="true">↵</span>
      </div>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {!items.length && (mode !== "files" || listing) && <p role="status">No matches.</p>}
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> {mode === "files" ? "Open file" : mode === "palettes" ? "Apply palette" : "Run command"}</span></footer>
  </dialog>;
}
