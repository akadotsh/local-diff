---
name: local-diff
description: Open Local Diff so the person can review local Git changes in a graphical viewer from any shell or coding agent. Use when asked to show changes in Local Diff or open Local Diff for review.
---

# Local Diff

Run `local-diff` in the repository. It starts a local server, prints its URL, opens the person's browser, and returns. The person can select code and use **Copy for agent** to paste their question and context back into the conversation.

For remote, headless or shared background sessions, run `local-diff --no-open` to print the URL without opening a window. On a remote machine the person must forward the printed port to their computer before opening it locally. The server listens only on loopback; do not expose it publicly.

Inside Rex, the optional Pixel integration opens the viewer in a split pane instead of the browser. Use the session and pane supplied by your terminal integration when available:

```sh
local-diff --session <session-id> --block <pane-id>
```

Otherwise, `local-diff` uses `REX_SESSION` and `REX_BLOCK` when present. In a shared background shell these can describe another pane: use reliable explicit identifiers, or `--no-open` and give the person the printed URL. Do not use `rex whoami` to guess the destination. **Ask Agent** can insert context directly into recognized Rex agent panes; the person presses Enter to submit it.

Use `--cwd <repository-path>` if your shell is elsewhere, and `--split below` for a top/bottom layout (default: right).

After opening the viewer, report that it is ready. Do not poll or scrape the viewer while waiting for feedback. Questions the person sends back are normal conversation messages; opening the viewer does not itself approve changes or authorize further work.
