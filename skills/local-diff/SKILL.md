---
name: local-diff
description: Open Local Diff so the person can review local Git changes in a graphical viewer from any shell or coding agent. Use when asked to review local changes, inspect a diff before committing or pushing, show what changed, or open Local Diff for review.
---

# Local Diff

Open Local Diff in the repository whenever the person wants to review local Git changes visually — including before committing or pushing. Prefer the terminal viewer when the person is using Rex; use the browser outside Rex. The person can select code, queue review comments, and use **Copy for agent** (or **Ask Agent** in Rex) to send feedback back into the conversation.

For an explicitly headless request or a remote machine without a local viewer, run `local-diff --no-open` to print the URL. On a remote machine the person must forward the printed port to their computer before opening it locally. The server listens only on loopback; do not expose it publicly. A shared background shell alone is not a reason to choose `--no-open`.

Inside Rex, run one command:

```sh
local-diff --rex
```

The CLI opens Pixel in a Rex split when its own process can be matched reliably to a pane. Shared background daemons can serve multiple panes: when the originating pane is unknown and exactly one Rex session exists, the CLI opens a new tab in that session instead. It does not guess from the focused pane or working directory. Supplied reliable pane context can override discovery:

```sh
local-diff --session <session-id> --block <pane-id>
```

Do not run `rex ls`, `rex block call`, `ps`, or `rex whoami` yourself to discover a pane. Discovery belongs to the CLI, so the person only needs to approve the launch command, rather than every inspection. If the shell sandbox blocks the launch, request approval for the same `local-diff --rex` command outside the sandbox once. Do not retry discovery with separate tools or change the agent's permission settings.

If multiple Rex sessions exist and the CLI cannot identify its pane, report its error and ask which session to use. Run `local-diff --rex --session <session-id>` to open a new tab there. Do not silently switch a terminal request to a browser URL. Outside Rex, run `local-diff` to open the browser normally.

**Ask Agent** can insert context directly into recognized Rex agent panes; the person presses Enter to submit it.

Use `--cwd <repository-path>` if your shell is elsewhere, and `--split below` for a top/bottom layout (default: right).

After opening the viewer, report that it is ready and stop before committing or pushing until the person confirms. Do not poll or scrape the viewer while waiting for feedback. Questions or review comments the person sends back are normal conversation messages; opening the viewer does not itself approve changes or authorize further work.
