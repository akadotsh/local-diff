import * as stylex from "@stylexjs/stylex";

export const styles = stylex.create({
  quickSwitcher: {
    width: "min(620px, calc(100vw - 32px))",
    maxHeight: "calc(100dvh - 48px)",
    margin: "clamp(24px, 12dvh, 120px) auto auto",
    padding: "0",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "12px",
    backgroundColor: "var(--surface-raised)",
    color: "var(--text)",
    boxShadow: "var(--picker-shadow)",
    overflow: "hidden",
  },
  quickInputRow: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "14px 16px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
  },
  quickResults: {
    maxHeight: "min(320px, 48dvh)",
    minHeight: "0",
    overflowY: "auto",
    padding: "4px 8px 8px",
  },
  appHeader: {
    flex: "none",
    minHeight: "var(--header-min-height)",
    display: "flex",
    alignItems: "center",
    gap: {
      default: "8px",
      "@media (max-width: 560px)": "6px"
    },
    padding: {
      default: "var(--header-padding)",
      "@media (max-width: 560px)": "8px 10px"
    },
    backgroundColor: "var(--surface)",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
  },
  appIdentity: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flex: "none",
    minWidth: "0",
    whiteSpace: "nowrap"
  },
  repositoryContext: {
    display: "flex",
    alignItems: "center",
    flex: "1",
    minWidth: "0",
    gap: "10px",
    paddingLeft: {
      default: "14px",
      "@media (max-width: 560px)": "2px"
    },
  },
  repositoryName: {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: "13px",
    fontWeight: "550",
    color: "var(--text)",
  },
  repositoryBranch: {
    display: {
      default: "inline-flex",
      "@media (max-width: 760px)": "none"
    },
    alignItems: "center",
    gap: "4px",
    minWidth: "0",
    maxWidth: "35%",
    color: "var(--muted)",
    fontSize: "11px",
    whiteSpace: "nowrap",
  },
  mobileTabs: {
    display: {
      default: "none",
      "@media (max-width: 560px)": "flex"
    },
    alignItems: "center"
  },
  headerSearchButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: "7px",
    minHeight: "var(--toolbar-control-size)",
    padding: {
      default: "4px 8px 4px 9px",
      "@media (max-width: 520px)": "4px 8px"
    },
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "6px",
    backgroundColor: "transparent",
    color: "var(--text-secondary)",
    fontSize: "12px",
    whiteSpace: "nowrap",
  },
  headerSearchShortcut: {
    display: {
      default: "inline-flex",
      "@media (max-width: 520px)": "none"
    },
    alignItems: "center",
    height: "18px",
    padding: "0 5px",
    marginLeft: "6px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "4px",
    fontSize: "10px",
    lineHeight: "1",
    color: "var(--muted)",
    fontFamily: "inherit"
  },
  headerIconButton: {
    display: "grid",
    placeItems: "center",
    flex: "none",
    width: "var(--toolbar-control-size)",
    minHeight: "var(--toolbar-control-size)",
    padding: "5px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "6px",
    backgroundColor: "transparent",
    color: "var(--muted)"
  },
  selectTrigger: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "7px",
    flexShrink: "0",
    minHeight: "30px",
    padding: "4px 8px 4px 10px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "6px",
    backgroundColor: "var(--surface-inset)",
    color: "var(--text)",
    fontSize: "12px",
    whiteSpace: "nowrap"
  },
  selectTriggerHeader: {
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "var(--text-secondary)",
  },
  selectTriggerInline: {
    minWidth: "0",
    maxWidth: "100%",
    minHeight: "28px",
    padding: "3px 8px",
    borderColor: {
      default: "var(--border)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--outline-border)"
      }
    },
    backgroundColor: {
      default: "var(--surface-raised)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--control)"
      }
    },
    color: "var(--text-secondary)",
    fontSize: "11.5px"
  },
  selectTriggerLabel: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap"
  },
  selectChevron: {
    width: "13px",
    height: "13px",
    color: "var(--muted)",
    flexShrink: "0",
    transition: {
      default: "transform 150ms var(--ease-out), color 120ms ease",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  selectChevronOpen: {
    transform: "rotate(180deg)",
    color: "var(--text)"
  },
  selectPopover: {
    position: "fixed",
    zIndex: "50",
    maxWidth: "min(280px, calc(100vw - 16px))",
    maxHeight: "min(260px, calc(100dvh - 24px))",
    overflowY: "auto",
    padding: "4px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "8px",
    backgroundColor: "var(--surface-raised)",
    color: "var(--text)",
    boxShadow: "var(--menu-shadow)",
    outline: "none",
    opacity: "1",
    transform: "translateY(0) scale(1)",
    transition: {
      default: "opacity 140ms var(--ease-out), transform 140ms var(--ease-out)",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  selectOption: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    minHeight: "28px",
    padding: "5px 8px 5px 9px",
    borderRadius: "5px",
    color: "var(--text-secondary)",
    fontSize: "12px",
    cursor: "pointer",
    userSelect: "none"
  },
  selectOptionHighlighted: {
    backgroundColor: "var(--picker-selected)",
    color: "var(--text)"
  },
  selectOptionSelected: {
    color: "var(--text)",
    fontWeight: "500"
  },
  selectOptionLabel: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap"
  },
  selectOptionCheck: {
    display: "grid",
    placeItems: "center",
    width: "14px",
    height: "14px",
    flexShrink: "0",
    color: "var(--text)"
  },
  sidebarHeading: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    minHeight: "32px",
    marginBottom: "10px",
    flexShrink: "0"
  },
  fileCount: {
    minWidth: "20px",
    textAlign: "center",
    borderRadius: "5px",
    padding: "0 5px",
    backgroundColor: "var(--selected)",
    color: "var(--text-secondary)",
    fontSize: "11px",
    fontVariantNumeric: "tabular-nums"
  },
  sidebarToggle: {
    display: {
      default: "grid",
      "@media (max-width: 560px)": "none"
    },
    placeItems: "center",
    flex: "none",
    width: "28px",
    minHeight: "28px",
    padding: "4px",
    backgroundColor: "transparent",
    borderColor: "transparent",
    color: "var(--text-secondary)"
  },
  sidebarModeButton: {
    display: "grid",
    placeItems: "center",
    flex: "none",
    width: "28px",
    minHeight: "28px",
    padding: "4px",
    backgroundColor: "transparent",
    borderColor: "transparent",
    color: "var(--text-secondary)"
  },
  fileItem: {
    display: "flex",
    alignItems: "center",
    gap: "4px",
    borderRadius: "5px",
    flexShrink: "0"
  },
  viewedToggle: {
    display: "grid",
    placeItems: "center",
    flex: "none",
    width: "28px",
    minHeight: "28px",
    padding: "5px",
    backgroundColor: "transparent",
    borderWidth: "0",
    color: "var(--muted)"
  },
  changeTotals: {
    display: "flex",
    gap: "5px",
    fontSize: "10px",
    fontVariantNumeric: "tabular-nums"
  },
  sidebarFooter: {
    display: "flex",
    alignItems: "center",
    gap: "7px",
    marginTop: "auto",
    padding: "8px 4px 2px",
    color: "var(--muted)",
    fontSize: "10px",
    whiteSpace: "nowrap",
    flexShrink: "0"
  },
  connectionDot: {
    width: "5px",
    height: "5px",
    borderRadius: "50%",
    backgroundColor: "#94bda0",
    flex: "none"
  },
  sidebarSettings: {
    position: "relative",
    flex: "none"
  },
  sidebarSettingsTrigger: {
    display: "grid",
    placeItems: "center",
    width: "var(--settings-control-size)",
    minHeight: "var(--settings-control-size)",
    padding: "5px",
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "var(--muted)"
  },
  settingsDialog: {
    width: {
      default: "min(680px, calc(100vw - 32px))",
      "@media (max-width: 560px)": "min(460px, calc(100vw - 20px))"
    },
    maxWidth: "none",
    height: "min(680px, calc(100dvh - 32px))",
    maxHeight: {
      default: "calc(100vh - 32px)",
      "@media (max-width: 560px)": "calc(100vh - 20px)"
    },
    padding: "0",
    overflow: "hidden",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "10px",
    backgroundColor: "var(--surface-raised)",
    color: "var(--text)",
    boxShadow: "0 16px 48px #0007",
    opacity: "1",
    transform: "translateY(0) scale(1)",
    transition: {
      default: "opacity 160ms var(--ease-out), transform 160ms var(--ease-out)",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  settingsDialogHeader: {
    display: "flex",
    flexShrink: "0",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "16px",
    padding: "17px 20px 14px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)"
  },
  settingsClose: {
    display: "grid",
    placeItems: "center",
    width: "30px",
    minHeight: "30px",
    padding: "5px",
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "var(--muted)"
  },
  settingsDialogBody: {
    display: "grid",
    flex: "1",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto minmax(0, 1fr)",
    minHeight: "0"
  },
  settingsNav: {
    display: "flex",
    flexDirection: "row",
    gap: "4px",
    padding: {
      default: "8px 20px",
      "@media (max-width: 560px)": "8px 14px"
    },
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
    backgroundColor: "transparent"
  },
  settingsNavItem: {
    display: "flex",
    alignItems: "center",
    gap: "9px",
    width: "auto",
    minHeight: {
      default: "34px",
      "@media (max-width: 560px)": "30px"
    },
    padding: {
      default: "6px 9px",
      "@media (max-width: 560px)": "5px 8px"
    },
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: "6px",
    backgroundColor: "transparent",
    color: "var(--text-secondary)",
    textAlign: "left",
    fontSize: "12px",
    transition: {
      default: "color 120ms ease, background-color 120ms ease",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  settingsContent: {
    minWidth: "0",
    minHeight: "0",
    gridRow: "2",
    overflowY: "auto",
    scrollbarGutter: "stable",
    padding: {
      default: "19px 20px 20px",
      "@media (max-width: 560px)": "15px 14px 16px"
    }
  },
  settingsNavItemSelected: {
    backgroundColor: "var(--selected)",
    color: "var(--text)",
  },
  settingsChoiceSelected: {
    borderColor: "var(--accent)",
    backgroundColor: "color-mix(in srgb, var(--selected) 72%, var(--app-bg))",
  },
  layoutChoices: {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: {
      default: "9px",
      "@media (max-width: 560px)": "7px"
    },
    margin: "0",
    padding: "0"
  },
  layoutChoice: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    minWidth: "0",
    padding: {
      default: "8px",
      "@media (max-width: 560px)": "7px"
    },
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "7px",
    backgroundColor: "transparent",
    cursor: "pointer",
    transition: {
      default: "transform 120ms var(--ease-out), border-color 120ms ease, background-color 120ms ease",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  layoutChoiceHeading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px"
  },
  layoutChoiceLabel: {
    fontSize: "12px",
    fontWeight: "550"
  },
  layoutChoiceRadio: {
    display: "grid",
    placeItems: "center",
    flex: "none",
    width: "16px",
    height: "16px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "#777780",
    borderRadius: "50%",
    color: "#19191b"
  },
  themeChoices: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: {
      default: "8px",
      "@media (max-width: 560px)": "6px"
    }
  },
  themeChoice: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    minWidth: "0",
    padding: {
      default: "8px",
      "@media (max-width: 560px)": "6px"
    },
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "7px",
    backgroundColor: "transparent",
    cursor: "pointer",
    transition: {
      default: "border-color 120ms ease, background-color 120ms ease, transform 120ms var(--ease-out)",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  themeChoiceLabel: {
    color: "var(--text)",
    fontSize: "12px",
    fontWeight: "550"
  },
  densityChoices: {
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(3, minmax(0, 1fr))",
      "@media (max-width: 420px)": "1fr"
    },
    gap: {
      default: "8px",
      "@media (max-width: 560px)": "6px"
    }
  },
  densityChoice: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    minWidth: "0",
    padding: "9px 11px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "7px",
    backgroundColor: "transparent",
    cursor: "pointer",
    transition: {
      default: "border-color 120ms ease, background-color 120ms ease, transform 120ms var(--ease-out)",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  paletteChoices: {
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(3, minmax(0, 1fr))",
      "@media (max-width: 560px)": "repeat(2, minmax(0, 1fr))"
    },
    gap: {
      default: "8px",
      "@media (max-width: 560px)": "6px"
    }
  },
  paletteChoiceLeading: {
    display: "flex",
    alignItems: "center",
    gap: "9px",
    minWidth: "0",
    justifyContent: "space-between"
  },
  paletteChoice: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: "9px"
  },
  palettePreview: {
    width: "100%",
    height: "44px",
    borderRadius: "4px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)"
  },
  paletteDescription: {
    display: "block",
    marginTop: "2px",
    fontSize: "10px",
    fontWeight: "400",
    color: "var(--muted)"
  },
  toggleList: {
    display: "flex",
    flexDirection: "column",
    gap: "8px"
  },
  toggleCard: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "14px",
    padding: "12px 0",
    borderWidth: "0",
    borderBottomWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "0",
    backgroundColor: "transparent",
    cursor: "pointer",
    transition: {
      default: "border-color 120ms ease, background-color 120ms ease, transform 120ms var(--ease-out)",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  toggleCopy: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    minWidth: "0"
  },
  toggleDescription: {
    color: "var(--muted)",
    fontSize: "11px",
    lineHeight: "1.35"
  },
  toggleSwitch: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    flexShrink: "0",
    width: "32px",
    height: "18px",
    padding: "2px",
    borderRadius: "999px",
    backgroundColor: "var(--control)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    transition: {
      default: "background-color 140ms ease, border-color 140ms ease",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  toggleThumb: {
    width: "12px",
    height: "12px",
    borderRadius: "50%",
    backgroundColor: "var(--text-secondary)",
    transform: "translateX(0)",
    transition: {
      default: "transform 150ms var(--ease-out), background-color 140ms ease",
      "@media (prefers-reduced-motion: reduce)": "none"
    }
  },
  toggleSwitchOn: {
    backgroundColor: "var(--accent-strong)",
    borderColor: "var(--accent-strong)",
  },
  toggleThumbOn: {
    transform: "translateX(14px)",
    backgroundColor: "var(--accent-contrast)",
  },
  shortcutList: {
    display: "flex",
    flexDirection: "column",
    gap: "6px"
  },
  shortcutRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "6px 10px",
    borderRadius: "6px",
    backgroundColor: "var(--app-bg)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    fontSize: "11.5px",
    color: "var(--text-secondary)"
  },
  shortcutKeys: {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    flexShrink: "0"
  },
  footerBranch: {
    marginLeft: "auto",
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: "80px"
  },
  diffContent: {
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    overflow: "hidden",
    backgroundColor: "var(--diffs-surface, var(--app-bg))"
  },
  codeScroll: {
    flex: "1",
    minHeight: "0",
    overflow: "auto",
    overflowAnchor: "none",
    backgroundColor: "var(--diffs-surface, var(--app-bg))"
  },
  codeScrollContent: {
    display: "flex",
    flexDirection: "column",
    minHeight: "100%",
    backgroundColor: "var(--diffs-surface, var(--app-bg))"
  },
  reviewNotes: {
    padding: "9px 18px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
    flexShrink: "0",
    color: "var(--muted)",
    fontSize: "12px"
  },
  emptyState: {
    display: "flex",
    flex: "1",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "220px",
    padding: "40px 24px",
    textAlign: "center"
  },
  emptyIcon: {
    display: "grid",
    placeItems: "center",
    width: "48px",
    height: "48px",
    marginBottom: "17px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "13px",
    backgroundColor: "var(--hover)",
    color: "var(--text-secondary)",
    boxShadow: "0 2px 5px #0002"
  },
  collapsedDiff: {
    width: "100%",
    padding: "12px 18px",
    borderWidth: "0",
    borderRadius: "0",
    backgroundColor: "var(--surface)",
    textAlign: "left",
    color: "var(--muted)"
  },
  autoCollapsedCard: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "12px",
    padding: "10px 18px",
    backgroundColor: "var(--surface)"
  },
  autoCollapsedTitle: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "6px",
    minWidth: "0",
    flex: "1"
  },
  autoCollapsedPath: {
    fontSize: "12.5px",
    fontWeight: "550",
    color: "var(--text)",
    overflowWrap: "anywhere"
  },
  autoCollapsedBadge: {
    display: "inline-flex",
    alignItems: "center",
    padding: "1px 7px",
    borderRadius: "999px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    backgroundColor: "var(--surface-inset)",
    color: "var(--muted)",
    fontSize: "11px",
    whiteSpace: "nowrap"
  },
  autoCollapsedActions: {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    flexShrink: "0"
  },
  autoCollapsedButton: {
    minHeight: "26px",
    padding: "3px 10px",
    fontSize: "11.5px",
    fontWeight: "500",
    color: "var(--text)",
    backgroundColor: "var(--control)",
    borderColor: "var(--outline-border)",
    whiteSpace: "nowrap"
  },
  status: {
    position: "fixed",
    zIndex: "6",
    bottom: "16px",
    right: "16px",
    maxWidth: "calc(100% - 32px)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--outline-border)",
    borderRadius: "8px",
    padding: "10px 14px",
    backgroundColor: "var(--surface-raised)",
    boxShadow: "0 6px 24px #0003",
    fontSize: "12px"
  },
  appError: {
    color: "#ffb4ab",
    whiteSpace: "pre-wrap"
  },
  copyFilename: {
    display: "inline-grid",
    placeItems: "center",
    width: "28px",
    minHeight: "28px",
    marginLeft: "4px",
    padding: "5px",
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "var(--muted)",
    verticalAlign: "middle"
  },
  inlineComposer: {
    maxWidth: "680px",
    margin: {
      default: "10px 14px 14px",
      "@media (max-width: 480px)": "8px"
    },
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: {
      default: "var(--outline-border)",
      ":focus-within": "var(--composer-focus-border)"
    },
    borderRadius: "10px",
    backgroundColor: "var(--composer-bg)",
    boxShadow: "var(--composer-shadow)",
    color: "var(--text)",
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif",
    fontSize: "13px",
    lineHeight: "1.5",
    whiteSpace: "normal",
    overflowWrap: "anywhere",
    overflow: "hidden",
    transformOrigin: "top left",
    transition: {
      default: null,
      "@media (prefers-reduced-motion: no-preference)": "opacity 160ms var(--ease-out), transform 160ms var(--ease-out), border-color 140ms ease"
    }
  },
  composerHeading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    padding: "9px 10px 2px 14px",
    paddingLeft: {
      default: null,
      "@media (max-width: 480px)": "12px"
    }
  },
  composerTitle: {
    display: "flex",
    alignItems: "center",
    gap: "7px",
    minWidth: "0"
  },
  composerLineBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    marginLeft: "2px",
    padding: "1px 6px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "5px",
    backgroundColor: "var(--surface-inset)",
    color: "var(--text-secondary)",
    fontFamily: "ui-monospace, SFMono-Regular, monospace",
    fontSize: "10.5px",
    lineHeight: "1.45",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap"
  },
  composerLineSideNew: {
    color: "light-dark(#3b724b, #94bda0)"
  },
  composerLineSideOld: {
    color: "light-dark(#9e474d, #d69397)"
  },
  composerClose: {
    display: "grid",
    placeItems: "center",
    flex: "none",
    padding: "4px",
    width: "24px",
    minHeight: "24px",
    borderWidth: "0",
    borderColor: "transparent",
    borderRadius: "6px",
    backgroundColor: {
      default: "transparent",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--hover)"
      }
    },
    color: {
      default: "var(--muted)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--text)"
      }
    }
  },
  composerActions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    padding: "7px 10px",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "var(--border)",
    backgroundColor: "var(--composer-footer)",
    flexWrap: "wrap"
  },
  composerDestination: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    minWidth: "0",
    maxWidth: {
      default: "55%",
      "@media (max-width: 480px)": "100%"
    },
    flex: {
      default: "0 1 auto",
      "@media (max-width: 480px)": "1 1 140px"
    }
  },
  composerShortcutHint: {
    display: {
      default: "inline-flex",
      "@media (max-width: 480px)": "none"
    },
    alignItems: "center",
    gap: "5px",
    paddingLeft: "4px",
    color: "var(--muted)",
    fontSize: "11px",
    whiteSpace: "nowrap"
  },
  composerButtonGroup: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    marginLeft: "auto"
  },
  composerSecondaryButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flex: "none",
    gap: "6px",
    minHeight: "28px",
    padding: "4px 10px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: {
      default: "var(--border)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--outline-border)"
      }
    },
    borderRadius: "6px",
    backgroundColor: {
      default: "transparent",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--hover)"
      }
    },
    color: {
      default: "var(--text-secondary)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--text)"
      }
    },
    fontSize: "11.5px",
    fontWeight: "500",
    whiteSpace: "nowrap"
  },
  composerSecondaryButtonCopied: {
    color: "light-dark(#3b724b, #94bda0)",
    borderColor: "color-mix(in srgb, light-dark(#3b724b, #94bda0) 35%, var(--border))"
  },
  askAgentButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flex: "none",
    gap: "6px",
    minHeight: "28px",
    padding: "4px 11px",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: {
      default: "transparent",
      ":disabled": "var(--border)"
    },
    borderRadius: "6px",
    backgroundColor: {
      default: "var(--primary-button-bg)",
      ":hover": {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "var(--primary-button-hover)"
      },
      ":disabled": "var(--selected)"
    },
    color: {
      default: "var(--primary-button-text)",
      ":disabled": "var(--muted)"
    },
    opacity: {
      default: "1",
      ":disabled": "1"
    },
    fontSize: "11.5px",
    fontWeight: "600",
    whiteSpace: "nowrap",
    boxShadow: {
      default: "0 1px 2px #0002",
      ":disabled": "none"
    }
  },
  composerNotice: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "7px 14px 9px",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "var(--border)",
    backgroundColor: "var(--surface-inset)",
    color: "var(--text-secondary)",
    fontSize: "11.5px"
  },
  agentIcon: {
    colorScheme: "light",
    display: "block",
    width: "20px",
    height: "20px",
    padding: "2px",
    borderRadius: "4px",
    backgroundColor: "#fff",
    objectFit: "contain",
    flexShrink: "0"
  },
  sidebarModes: {
    display: "flex",
    gap: "2px"
  },
  changesSidebar: {
    flex: "1",
    minHeight: "0",
    overflow: "auto"
  },
  explorerHost: {
    display: "flex",
    flex: "1",
    minHeight: "0",
    flexDirection: "column"
  },
  explorerSidebar: {
    display: "flex",
    flex: "1",
    minHeight: "0",
    flexDirection: "column"
  },
  repositoryTree: {
    flex: "1",
    minHeight: "0"
  },
  sourceContent: {
    minWidth: "0",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column"
  },
  explorerTabs: {
    display: "flex",
    alignItems: "stretch",
    flexShrink: "0",
    minWidth: "0",
    minHeight: "34px",
    gap: "0",
    padding: "0",
    overflowX: "auto",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
    backgroundColor: "var(--surface)"
  },
  explorerTab: {
    display: "flex",
    flex: "0 0 auto",
    alignItems: "center",
    width: "fit-content",
    minWidth: "0",
    maxWidth: "180px",
    borderTopWidth: "0",
    borderBottomWidth: "0",
    borderLeftWidth: "1px",
    borderRightWidth: "1px",
    borderStyle: "solid",
    borderColor: "var(--border)",
    borderRadius: "0",
    backgroundColor: "transparent"
  },
  explorerTabSelect: {
    flex: "0 1 auto",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minHeight: "26px",
    padding: "0 4px 0 8px",
    borderWidth: "0",
    borderRadius: "4px",
    backgroundColor: "transparent",
    color: "var(--muted)",
    fontSize: "12px",
    cursor: "pointer"
  },
  explorerTabActive: {
    borderColor: "var(--border)",
    backgroundColor: "var(--selected)"
  },
  explorerTabLabelActive: {
    color: "var(--text)"
  },
  explorerTabClose: {
    display: "grid",
    placeItems: "center",
    width: "20px",
    height: "20px",
    marginRight: "3px",
    minHeight: "0",
    flexShrink: "0",
    borderWidth: "0",
    borderRadius: "4px",
    padding: "0",
    backgroundColor: "transparent",
    color: "var(--muted)",
    cursor: "pointer",
    transition: "opacity 100ms ease-out, color 100ms ease-out, transform 120ms var(--ease-out)",
    ":hover": { color: "var(--text)" },
  },
  srOnly: {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap"
  },
  sidebarResize: {
    position: "absolute",
    zIndex: "3",
    top: "0",
    bottom: "0",
    left: "calc(var(--sidebar-width) - 4px)",
    width: "8px",
    cursor: "col-resize",
    touchAction: "none",
    display: {
      default: null,
      "@media (max-width: 560px)": "none"
    }
  },
  sidebarResizeRight: {
    left: "auto",
    right: "calc(var(--sidebar-width) - 4px)"
  },
  markdownPreviewToolbar: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: "10px",
    padding: "8px 16px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
    color: "var(--muted)",
    fontSize: "12px"
  },
  sourceToolbar: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: "10px",
    padding: "8px 16px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "var(--border)",
    color: "var(--muted)",
    fontSize: "12px"
  },
  markdownPreview: {
    width: "min(820px,100%)",
    margin: "24px auto",
    padding: "0 24px 48px",
    lineHeight: "1.75",
    overflowWrap: "anywhere"
  },
  repositoryImagePreview: {
    display: "block",
    maxWidth: "100%",
    maxHeight: "100%",
    objectFit: "contain",
    margin: "auto"
  }
});
