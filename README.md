# ![Logo](docs/logo-small.png) Local Diff

A graphical Git diff viewer for any shell or coding agent, powered by [Pierre Diffs](https://diffs.com/docs). Review changes, browse files, and copy selected code and questions into your agent.

![Local Diff showing a Git diff](https://raw.githubusercontent.com/akadotsh/local-diff/main/docs/screenshot.png)

## Installation

### Homebrew (Apple Silicon macOS)

Requires macOS 14 or newer and Git. Node.js and npm are not required.

```sh
brew install akadotsh/tap/local-diff
```

Upgrade with `brew upgrade local-diff` and uninstall with `brew uninstall local-diff`.

### Standalone (Apple Silicon macOS)

Requires macOS 14 or newer and Git. Node.js and npm are not required.

```sh
curl -fsSL https://raw.githubusercontent.com/akadotsh/local-diff/main/install.sh | sh
```

The installer verifies the release checksum and installs `~/.local/bin/local-diff`. Rerun the command to upgrade.

To uninstall:

```sh
rm -f "$HOME/.local/bin/local-diff"
rm -rf "$HOME/.local/share/local-diff"
```

### npm or pnpm

Available on [npm](https://www.npmjs.com/package/@akadotsh/local-diff). The command is `local-diff`.

Requires Node.js 22 or newer and Git. Allow install scripts for `@zenbu-labs/pixel` if your package manager blocks them.

```sh
npm install -g @akadotsh/local-diff --allow-scripts=@zenbu-labs/pixel
# or
pnpm add -g @akadotsh/local-diff
```

If you previously installed `rex-pierre-diffs`, remove it with `npm uninstall -g rex-pierre-diffs` or `pnpm remove -g rex-pierre-diffs`, using the manager that installed it, then install the package above. Use `local-diff` in place of `rex-pierre-diffs` or `rpd`.

Run `local-diff upgrade` to update. To uninstall, remove the global package with the package manager you used.

## Use

From a Git repository, run:

```sh
local-diff
```

- Choose **All changes**, **Working tree**, or **Staged** to review a diff.
- Switch between **Changes** and **Explorer** to review changes or browse repository files.
- Use **+** in a file's diff header to stage it, or **−** to unstage it. These actions apply to the whole file; files with staged and unstaged edits show both controls in **All changes**.
- Use **Go to file** to find a file and **Commands** to change views and settings.
- Select lines, add a question, and click **Copy for agent** to paste the context into your coding agent.

Staging changes the Git index and preserves working files. Settings control appearance and display density; Automatic density uses compact spacing in smaller panes.

To print the viewer URL without opening a window:

```sh
local-diff --no-open
```

Use `local-diff --web` to open the viewer in your default browser, even inside Rex.

For remote use, forward the printed port to your computer and open the URL locally. The server listens on loopback only. Run `local-diff --help` for all options.

## Coding agents

Install the bundled skill locally:

```sh
local-diff agent setup
```

Restart Codex, Claude Code, or another agent with skill support, then ask: **“Open Local Diff for review.”** The skill launches the viewer in your browser or inside Rex when available.

Existing skills are preserved. After upgrading, `local-diff agent setup --force` refreshes the installed copies and overwrites any personal edits. Use `--dry-run` to preview the destinations.

## Rex Terminal support

[Rex Terminal](https://www.superlogical.com/rex) is optional. To open the viewer inside Rex, run:

```sh
local-diff --rex
```

The viewer opens in a split when the originating pane can be identified, or in a new tab when exactly one Rex session exists. With multiple sessions, use `--session ID`; add `--block ID` to split beside a specific pane.

For a top/bottom split, use `local-diff --rex --split below`. The standalone installation includes Pixel and its Electron runtime. Tested on macOS ARM64 in Rex.

This is an independent, community-maintained project.

## Development

See the [development guide](docs/development.md) to build and test from a checkout.

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES/).
