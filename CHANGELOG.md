# Changelog

## 0.1.9

- Add branch-scoped review checkpoints to capture staged, unstaged, and untracked changes without modifying Git or the working tree.
- Add `--web` CLI option to force opening the viewer in your default browser even inside a Rex Terminal session.
- Add Homebrew distribution support (`brew install akadotsh/tap/local-diff`) with automated formula updates and Homebrew-aware `local-diff upgrade` guidance.
- Prebundle the StyleX runtime in Vite development builds.

## 0.1.8

- Batch Git patch requests and prefetch diffs ahead of scrolling for faster large-diff reviews.
- Polish file preview tabs, icons, and background styling in Explorer mode.
- Align the right-side sidebar resize handle and auto-dismiss staging status messages.
- Broaden the Local Diff agent skill for pre-commit and pre-push reviews.

## 0.1.7

- Scroll faster through diffs and source files in the terminal while keeping small trackpad movements precise.
- Reduce stuttering in large reviews by limiting offscreen animations, reusing the rendered diff list, and prefetching patches in the direction of travel.
- Follow the system color theme by default and let the Explorer tree fill the available height.
- Correct the shortcut labels for file search and hunk navigation.

## 0.1.6

### Review workflow

- Jump between diff hunks with keyboard shortcuts or the command palette. Mark files as viewed, track progress in the Changes sidebar, and jump to the next unviewed file.
- Queue comments on selected diff lines and copy them together as a review batch.
- Stage or unstage all changes in a file from its diff header.

### Performance and layout

- Load file summaries first and fetch individual patches as needed, so large diffs can open sooner. Keep scrolling stable as more patches load.
- Adapt the viewer layout to the space available in the terminal pane.

### Packaging

- Build the Pixel host before npm publish checks and use npm trusted publishing through OIDC.

## 0.1.3

### Upgrade requirement

The viewer opens through Pixel and its Electron runtime inside the terminal. Requires macOS 14 or newer. The npm installation requires Node.js 22 or newer.

### Improvements

- Ask your coding agent directly below selected diff lines using a compact inline composer.
- Filter the destination picker to recognized coding-agent panes, with agent names and icons for Codex, Claude Code, and OpenCode. Recheck the destination before insertion; messages are inserted without pressing Enter.
- Preserve scroll position while choosing an agent or typing a question.
- Copy repository-relative file paths from diff headers.
- Refine the Rex-style UI with a sliding sidebar, clearer empty states, improved spacing, and reduced-motion support.
- Refresh Local Diff branding, logo colors, and documentation.

### Notes

- The inline composer replaces the previous selection toolbar and modal. Local note creation and the source/message preview were removed from the composer.
- Agents running behind generic Node.js or Python wrappers may not be detected.

## 0.1.0

Initial release candidate: local Git diff viewer in a Rex terminal-browser split, Pierre Diffs rendering, line selection, review notes, and explicitly confirmed agent-pane text insertion.

The CLI and local server run on Node.js 20 or newer. End-to-end Rex verification remains pending.
