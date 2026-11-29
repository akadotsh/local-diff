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

From this repository in Rex, run `npm run dev` for the hot-reloading Pixel preview. Use `npm run local` to build and preview the production version. Press `Ctrl+C` to stop either preview.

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
