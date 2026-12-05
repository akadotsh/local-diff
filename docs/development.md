# Development

Clone the repository and install dependencies:

```sh
git clone https://github.com/akadotsh/local-diff.git
cd local-diff
npm ci
```

Run type checks, tests, and a production build:

```sh
npm run check
npm test
npm run build
```

## Test this checkout locally

From this repository, run `npm run dev` for the hot-reloading Pixel preview inside your terminal. Use `npm run local` to build and preview the production version. Press `Ctrl+C` to stop either preview.

The Pixel viewer needs terminal graphics. macOS Terminal.app falls back to Pixel's text-only renderer, which cannot display a browser surface. Local Diff exits with an explanation instead of opening an empty "web view" placeholder. Use Kitty or Rex for the terminal viewer.

In Warp, enable **Mouse Reporting** and **Scroll Reporting** under **Settings > Features > Terminal** so clicks, dragging, and scrolling reach Pixel. See [Warp's full-screen app settings](https://docs.warp.dev/terminal/more-features/full-screen-apps/).

In Warp (`TERM_PROGRAM=WarpTerminal`), the Pixel host selects full-frame rendering to avoid [Warp's ignored image crop rectangles](https://github.com/warpdotdev/warp/issues/16424). This uses the original terminal directly and preserves the React/Pierre interface. Full-frame updates may be slower than incremental updates. Other terminals keep Pixel's normal rendering mode.

Warp also has an [image input issue](https://github.com/warpdotdev/warp/issues/15882) that can block clicks and wheel events even with reporting enabled; full-frame rendering does not fix missing input events. Kitty has been reported working in manual testing; Rex is covered by the project's UI checks. The experimental `LOCAL_DIFF_WARP_BACKGROUND` workaround was removed after it broke viewport sizing in manual testing. Warp input remains unresolved.

Run type checks, builds, and automated backend, CLI, and Pixel tests with:

```sh
npm run test:local
```

To check the UI in the actual Pixel host:

```sh
npm run test:pixel:ui
```

This opens a temporary test tab, sends keyboard shortcuts through Rex to Pixel, and checks file search, the command palette, tab switching, and focus restoration. It closes the tab afterward and prints the location of a captured picker screenshot.

The test uses `REX_SESSION` when set, otherwise it discovers the session if exactly one exists. To select among multiple sessions, run `npm run test:pixel:ui -- session:YOUR_SESSION_ID`.

To build and test the macOS ARM64 standalone executable, see the [standalone build guide](standalone.md).
