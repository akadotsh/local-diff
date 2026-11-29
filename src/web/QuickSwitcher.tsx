import React, { useEffect, useMemo, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { styles } from "./styles";
import { quickMatch } from "./quickMatch";

export type QuickCommand = { label: string; shortcut?: string; status?: string; run: () => void };

export function QuickSwitcher({ mode, token, changedFiles, commands, onFile, onClose }: {
  mode: "files" | "commands";
  token: string;
  changedFiles: string[];
  commands: QuickCommand[];
  onFile: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [listing, setListing] = useState<{ paths: string[]; statuses: Record<string, string> }>();
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (mode !== "files") return;
    const controller = new AbortController();
    void fetch("/api/files", { signal: controller.signal, headers: { "x-review-token": token } })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load repository files");
        setListing(data);
      }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [mode, token]);
  const items = useMemo(() => {
    const changed = new Set(changedFiles);
    const entries: QuickCommand[] = mode === "commands" ? commands :
      [...new Set([...changed, ...(listing?.paths ?? [])])].map(path => ({
        label: path,
        status: listing?.statuses[path]?.trim() || (changed.has(path) ? "M" : undefined),
        run: () => onFile(path),
      }));
    return entries.map(item => ({ item, score: quickMatch(item.label, query) }))
      .filter(result => Number.isFinite(result.score))
      .sort((a, b) => a.score - b.score)
      // shortcut: cap rendered results at 100, virtualize if browsing more becomes necessary.
      .slice(0, 100).map(result => result.item);
  }, [mode, commands, changedFiles, listing, query, onFile]);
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
  return <dialog ref={dialog} className={`quick-switcher ${stylex.props(styles.quickSwitcher).className}`} aria-label={mode === "files" ? "Go to file" : "Command palette"}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <form className={stylex.props(styles.quickInputRow).className} onSubmit={event => {
      event.preventDefault();
      if (items[index]) choose(items[index]);
    }}>
      <svg className="quick-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      <input ref={input} type="search" role="combobox" aria-label={mode === "files" ? "Find a file" : "Find a command"}
        aria-autocomplete="list" aria-expanded="true" aria-controls="quick-results"
        aria-activedescendant={items[index] ? `quick-result-${index}` : undefined}
        placeholder={mode === "files" ? "Search files by name or path…" : "Search commands…"} value={query}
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
    <div className="quick-section-label" aria-hidden="true">{mode === "files" ? "Files" : "Commands"}{items.length === 100 && <span>Top 100 matches</span>}</div>
    <div id="quick-results" role="listbox" aria-label={mode === "files" ? "Files" : "Commands"} className={stylex.props(styles.quickResults).className}>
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
    {mode === "files" && !listing && !error && <p role="status">Loading repository files…</p>}
    {!items.length && (mode === "commands" || listing) && <p role="status">No matches.</p>}
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> {mode === "files" ? "Open file" : "Run command"}</span></footer>
  </dialog>;
}
