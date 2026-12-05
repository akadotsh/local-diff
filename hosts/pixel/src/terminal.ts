export function configureTerminal(env: Record<string, string | undefined>) {
  if (env.TERM_PROGRAM === "Apple_Terminal" || env.PIXEL_RENDERER === "cells") {
    throw new Error("Local Diff requires terminal graphics to display its React/Pierre viewer. The text-only renderer only shows a 'web view' placeholder. Use Kitty or Rex; macOS Terminal.app cannot display this viewer.");
  }
  // shortcut: avoid cropped placements until Warp fixes kitty source rectangles (#16424).
  if (env.TERM_PROGRAM === "WarpTerminal") env.TERMINAL_BROWSER_PRESENT = "full";
}
