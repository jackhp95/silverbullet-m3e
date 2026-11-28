// The two `<m3e-theme>` settings the app pins instead of inheriting from the
// library. Both defaults changed between @m3e/web 2.7.x and 2.12.x
// (variant: neutral -> tonal-spot, motion: standard -> expressive), so
// leaving them implicit made a version bump silently re-tint the chrome and
// put spring motion into the editing surface.
//
//   variant "neutral"  -- keeps the current, low-chroma chrome surfaces while
//                         the seed (`--ui-accent-color`) still sets the
//                         primary role; "tonal-spot" mutes a brand seed.
//   motion  "standard" -- the editor is a dense, repetitive workflow; the
//                         springy "expressive" curves belong to moments of
//                         delight, not to menus and dialogs opened all day.
//
// Pure module (no DOM, no `@m3e/web` import) so the standalone entry points
// and vitest can share it.

export const THEME_VARIANT = "neutral" as const;
export const THEME_MOTION = "standard" as const;

/** Pins `variant` and `motion` on a freshly created `<m3e-theme>`. */
export function pinThemeAttributes(theme: Element): void {
  theme.setAttribute("variant", THEME_VARIANT);
  theme.setAttribute("motion", THEME_MOTION);
}
