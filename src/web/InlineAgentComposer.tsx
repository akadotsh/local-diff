import * as stylex from "@stylexjs/stylex";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SelectMenu } from "./SelectMenu";
import { styles } from "./styles";

type AgentTarget = { id: string; label: string; agent: string; inRepo?: boolean };

const agentIcons: Record<string, string> = {
  Codex: new URL("./assets/codex.svg", import.meta.url).href,
  Claude: new URL("./assets/claude.svg", import.meta.url).href,
  OpenCode: new URL("./assets/opencode.svg", import.meta.url).href,
  Antigravity: new URL("./assets/antigravity.svg", import.meta.url).href,
};

const isTerminalHost = typeof navigator !== "undefined" && /local-diff-pixel|Electron/i.test(navigator.userAgent);
const isMacPlatform = typeof navigator !== "undefined" && !isTerminalHost && /Mac|iPhone|iPad/i.test(navigator.platform);
const submitShortcutLabel = isMacPlatform ? "⌘↵" : "⌃↵";

export function InlineAgentComposer({
  token,
  repoRoot,
  startLine,
  endLine,
  side,
  buildMessage,
  onStatus,
  onClose,
  draft,
}: {
  token: string;
  repoRoot?: string;
  startLine: number;
  endLine: number;
  side?: "old" | "new";
  buildMessage: (question: string) => string;
  onStatus?: (status: string) => void;
  onClose: () => void;
  draft?: { body: string; edit: (body: string) => void; queue: () => void };
}) {
  const storageKey = repoRoot ? `rex-review-agent:${repoRoot}` : "rex-review-agent";
  const [localQuestion, setQuestion] = useState("");
  const question = draft?.body ?? localQuestion;
  const [targets, setTargets] = useState<AgentTarget[]>([]);
  const [target, setTarget] = useState(() => localStorage.getItem(storageKey) || "");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => clearTimeout(copiedTimerRef.current);
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [startLine, endLine, side]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("dialog[open], .select-popover")) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/targets", { signal: controller.signal, headers: { "x-review-token": token } })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not find agent panes");
        return (data.blocks || []) as AgentTarget[];
      })
      .then(blocks => {
        setTargets(blocks);
        const saved = localStorage.getItem(storageKey);
        setTarget(current => {
          if (current && blocks.some(block => block.id === current)) return current;
          if (saved && blocks.some(block => block.id === saved)) return saved;
          const inRepoBlocks = blocks.filter(block => block.inRepo);
          if (inRepoBlocks.length === 1) return inRepoBlocks[0].id;
          if (blocks.length === 1) return blocks[0].id;
          return "";
        });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setTargets([]);
          setTarget("");
          const msg = error instanceof Error ? error.message : String(error);
          if (onStatus) onStatus(msg);
          else setNotice(msg);
        }
      });
    return () => controller.abort();
  }, [token, storageKey, startLine, endLine, side, onStatus]);

  const targetOptions = useMemo(() => {
    const labelCounts = new Map<string, number>();
    for (const item of targets) {
      const base = item.label || item.agent;
      labelCounts.set(base, (labelCounts.get(base) || 0) + 1);
    }
    return targets.map(item => {
      const base = item.label || item.agent;
      const duplicate = (labelCounts.get(base) || 0) > 1;
      return {
        value: item.id,
        label: duplicate ? `${base} · ${item.id.slice(-4)}` : base,
      };
    });
  }, [targets]);

  const selectedTarget = targets.find(item => item.id === target);
  const selectedAgent = selectedTarget?.agent;
  const agentName = selectedAgent === "Claude" ? "Claude Code" : selectedAgent;
  const agentIcon = selectedAgent ? agentIcons[selectedAgent] : undefined;
  const canSend = Boolean(selectedTarget) && !sending;

  const resizeTextarea = useCallback((element: HTMLTextAreaElement) => {
    element.style.height = "auto";
    element.style.height = `${Math.min(200, element.scrollHeight)}px`;
  }, []);

  async function handleCopy() {
    const body = buildMessage(question);
    try {
      await navigator.clipboard.writeText(body);
      setCopyFallback("");
      setNotice("");
      setCopied(true);
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
      onStatus?.("Copied to clipboard.");
    } catch {
      setCopyFallback(body);
      setNotice("Clipboard unavailable. Select and copy the context below.");
      onStatus?.("Clipboard unavailable. Select and copy the context below.");
    }
  }

  async function handleSend() {
    if (!selectedTarget || sending) return;
    setSending(true);
    setNotice("");
    onStatus?.("Sending…");
    try {
      const response = await fetch("/api/send", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-review-token": token,
        },
        body: JSON.stringify({ blockId: selectedTarget.id, message: buildMessage(question) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Delivery failed");
      localStorage.setItem(storageKey, selectedTarget.id);
      setQuestion("");
      onStatus?.("Inserted into selected pane. It was not submitted.");
      onClose();
    } catch (error) {
      const msg = `Delivery failed: ${error instanceof Error ? error.message : String(error)}`;
      setNotice(msg);
      onStatus?.(msg);
    } finally {
      setSending(false);
    }
  }

  const copyIcon = copied ? (
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-6.5" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
    </svg>
  );

  return (
    <div
      className={`inline-composer ${stylex.props(styles.inlineComposer).className}`}
      role="region"
      aria-label="Ask Agent about selected lines"
    >
      <div className={`composer-heading ${stylex.props(styles.composerHeading).className}`}>
        <div className={`composer-title ${stylex.props(styles.composerTitle).className}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 7 4 4-4 4m8 0h6" /></svg>
          <strong>Ask Agent</strong>
          <span className={`composer-line-badge ${stylex.props(styles.composerLineBadge).className}`}>
            <span>
              L{startLine}
              {endLine !== startLine ? `–${endLine}` : ""}
            </span>
            {side && (
              <>
                <span aria-hidden="true">·</span>
                <span className={stylex.props(side === "new" ? styles.composerLineSideNew : styles.composerLineSideOld).className}>
                  {side}
                </span>
              </>
            )}
          </span>
        </div>
        <button
          type="button"
          className={`composer-close ${stylex.props(styles.composerClose).className}`}
          aria-label="Close composer"
          title="Close (Esc)"
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
        </button>
      </div>
      <textarea
        ref={textareaRef}
        aria-label="Question for agent"
        value={draft?.body ?? question}
        onChange={event => {
          if (draft) draft.edit(event.target.value);
          else setQuestion(event.target.value);
          resizeTextarea(event.currentTarget);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            if (canSend) void handleSend();
            else if (targets.length === 0) void handleCopy();
          }
        }}
        placeholder="Ask about these lines, or leave blank to send code context…"
        rows={2}
      />
      <div className={`composer-actions ${stylex.props(styles.composerActions).className}`}>
        {targets.length > 0 ? (
          <div className={`composer-destination ${stylex.props(styles.composerDestination).className}`}>
            <SelectMenu
              ariaLabel="Target Rex pane"
              title={selectedTarget?.label || "Choose an agent pane"}
              placeholder="Choose agent pane…"
              value={target}
              options={targetOptions}
              onChange={next => {
                setTarget(next);
                localStorage.setItem(storageKey, next);
              }}
              align="start"
              variant="inline"
              icon={
                agentIcon ? (
                  <img className={`agent-icon ${stylex.props(styles.agentIcon).className}`} src={agentIcon} alt="" width="20" height="20" />
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m7 9 3 3-3 3m6 0h4" /></svg>
                )
              }
            />
          </div>
        ) : (
          <span className={stylex.props(styles.composerShortcutHint).className}>
            <kbd className="composer-shortcut-kbd">{submitShortcutLabel}</kbd>
            <span>to copy</span>
          </span>
        )}
        <div className={stylex.props(styles.composerButtonGroup).className}>
          {draft && <button type="button" disabled={!draft.body.trim()} onClick={draft.queue}>Queue comment</button>}
          {targets.length > 0 ? (
            <>
              <button
                type="button"
                className={`composer-secondary-button ${stylex.props(
                  styles.composerSecondaryButton,
                  copied && styles.composerSecondaryButtonCopied,
                ).className}`}
                title="Copy formatted context for any agent"
                onClick={() => void handleCopy()}
              >
                {copyIcon}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>
              <button
                type="button"
                className={`ask-agent-button ${stylex.props(styles.askAgentButton).className}`}
                disabled={!canSend}
                title={canSend ? `Send to ${agentName || "agent"} (${submitShortcutLabel})` : "Choose an agent pane first"}
                onClick={() => void handleSend()}
              >
                {agentIcon && <img className={`agent-icon ${stylex.props(styles.agentIcon).className}`} src={agentIcon} alt="" width="20" height="20" />}
                <span>{sending ? "Sending…" : agentName ? `Ask ${agentName}` : "Ask Agent"}</span>
                {!sending && <kbd className="composer-shortcut-kbd">{submitShortcutLabel}</kbd>}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={`ask-agent-button ${stylex.props(styles.askAgentButton).className}`}
              onClick={() => void handleCopy()}
            >
              {copyIcon}
              <span>{copied ? "Copied" : "Copy for agent"}</span>
            </button>
          )}
        </div>
      </div>
      {(notice || copyFallback) && (
        <div className={stylex.props(styles.composerNotice).className} role="status">
          {notice && <span>{notice}</span>}
          {copyFallback && (
            <textarea
              aria-label="Context to copy"
              readOnly
              value={copyFallback}
              rows={5}
              onFocus={event => event.currentTarget.select()}
            />
          )}
        </div>
      )}
    </div>
  );
}
