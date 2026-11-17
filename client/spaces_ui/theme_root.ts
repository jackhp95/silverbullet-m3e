// The standalone pages (login, setup wizard, Space Manager) had no
// `<m3e-theme>`, so their m3e components fell back to the library's built-in
// light roles: in a dark colour scheme the text typed into an `m3e-form-field`
// kept a dark on-surface and sank into the dark page. They now render inside
// one theme root, with the same pinned variant/motion as the editor
// (`m3e_chrome/theme_attrs.ts`) and the scheme following the OS.
//
// Registered here (not per entry) because this module is the only place that
// creates the element; the entries import it for the side effect + helper.
import "@m3e/web/theme";
import { pinThemeAttributes } from "../m3e_chrome/theme_attrs.ts";

// `_tokens.scss`'s own `--ui-accent-color` default -- the same seed the
// editor's chrome falls back to.
const STANDALONE_SEED = "#3569b8";

/** Appends a pinned `<m3e-theme>` to `root` and returns it as the render
 * target. `display: contents`, so layout is unchanged. */
export function mountStandaloneTheme(root: Element): HTMLElement {
  const theme = document.createElement("m3e-theme");
  theme.setAttribute("color", STANDALONE_SEED);
  theme.setAttribute("scheme", "auto");
  pinThemeAttributes(theme);
  root.appendChild(theme);
  return theme;
}
