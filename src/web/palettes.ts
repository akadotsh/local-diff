export type ThemePreference = "system" | "light" | "dark";
export type ThemeMode = Exclude<ThemePreference, "system">;

export type ThemePaletteId = "pierre" | "github" | "tokyo-night" | "catppuccin" | "vesper" | "rose-pine";

export type ThemePalette = {
  id: ThemePaletteId;
  label: string;
  description: string;
  darkTheme: string;
  lightTheme: string;
  darkDiffBg: string;
  lightDiffBg: string;
  darkSwatchBg: string;
  lightSwatchBg: string;
  accentSwatch: string;
};

export const THEME_PALETTES: readonly ThemePalette[] = [
  {
    id: "pierre",
    label: "Pierre",
    description: "Quiet graphite",
    darkTheme: "pierre-dark",
    lightTheme: "pierre-light",
    darkDiffBg: "#19191b",
    lightDiffBg: "#ffffff",
    darkSwatchBg: "#19191b",
    lightSwatchBg: "#f4f4f6",
    accentSwatch: "#8296c6",
  },
  {
    id: "github",
    label: "GitHub",
    description: "Crisp and familiar",
    darkTheme: "github-dark-default",
    lightTheme: "github-light-default",
    darkDiffBg: "#0d1117",
    lightDiffBg: "#ffffff",
    darkSwatchBg: "#0d1117",
    lightSwatchBg: "#f6f8fa",
    accentSwatch: "#58a6ff",
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    description: "Cool indigo",
    darkTheme: "tokyo-night",
    lightTheme: "one-light",
    darkDiffBg: "#1a1b26",
    lightDiffBg: "#fafafa",
    darkSwatchBg: "#1a1b26",
    lightSwatchBg: "#f0f1f5",
    accentSwatch: "#7aa2f7",
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    description: "Soft pastel",
    darkTheme: "catppuccin-mocha",
    lightTheme: "catppuccin-latte",
    darkDiffBg: "#1e1e2e",
    lightDiffBg: "#eff1f5",
    darkSwatchBg: "#1e1e2e",
    lightSwatchBg: "#e6e9ef",
    accentSwatch: "#cba6f7",
  },
  {
    id: "vesper",
    label: "Vesper",
    description: "Warm monochrome",
    darkTheme: "vesper",
    lightTheme: "vitesse-light",
    darkDiffBg: "#101010",
    lightDiffBg: "#ffffff",
    darkSwatchBg: "#101010",
    lightSwatchBg: "#f5f5f3",
    accentSwatch: "#ffc799",
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    description: "Muted rose and pine",
    darkTheme: "rose-pine",
    lightTheme: "rose-pine-dawn",
    darkDiffBg: "#191724",
    lightDiffBg: "#faf4ed",
    darkSwatchBg: "#191724",
    lightSwatchBg: "#faf4ed",
    accentSwatch: "#c4a7e7",
  },
] as const;

export function resolvePalette(id: string | null | undefined): ThemePalette {
  return THEME_PALETTES.find(palette => palette.id === id) ?? THEME_PALETTES[0];
}

export function resolveThemePreference(saved: string | null | undefined): ThemePreference {
  return saved === "system" || saved === "light" || saved === "dark" ? saved : "system";
}
