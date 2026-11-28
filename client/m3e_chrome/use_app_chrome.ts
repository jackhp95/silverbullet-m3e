// Browser edge: owns every effectful read `deriveChrome` needs (push state,
// the computed accent, the page body text) and wires `viewState.commands`
// into `ChromeActions`, then hands the pure result to `deriveChrome`.

import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { getNameFromPath } from "@silverbulletmd/silverbullet/lib/ref";
import type { Client } from "../client.ts";
import { findFrontmatterBlock } from "../codemirror/syntax/frontmatter_block.ts";
import { accentSeed } from "../lib/theme_seed.ts";
import { readPushState, togglePush } from "../push_toggle.ts";
import type { PushState } from "../lib/push_ui.ts";
import { MOBILE_MEDIA_QUERY } from "../lib/mobile.ts";
import type { AppViewState } from "../types/ui.ts";
import {
  deriveChrome,
  type AppChrome,
  type ChromeActions,
} from "./chrome_model.ts";
import { pinThemeAttributes } from "./theme_attrs.ts";

// `_tokens.scss`'s own `--ui-accent-color` default -- used only if the
// computed custom property can't be read at all (e.g. no matching rule).
const FALLBACK_ACCENT = "#3569b8";

/** The slice of `Client` the chrome needs -- kept narrow on purpose. */
export type ChromeClient = Pick<
  Client,
  | "bootConfig"
  | "ui"
  | "editorView"
  | "navigate"
  | "runCommandByName"
  | "startPageNavigate"
  | "currentPageMeta"
  | "spaceTheme"
>;

// Page body minus frontmatter, for the app bar's "N min read" subtitle.
// `editorView` is unset on MainUI's first render (fork `1f8b8943`).
function computeBodyText(client: ChromeClient): string {
  const state = client.editorView?.state;
  if (!state) return "";
  const block = findFrontmatterBlock(state);
  return block ? state.sliceDoc(block.to) : state.sliceDoc();
}

/** Appends `<m3e-theme data-sb-theme-root>` to `container` and returns it as
 * the Preact render target -- `applyTheme` finds it back by the same
 * attribute every render, so the theme root is mounted imperatively instead
 * of as a JSX child (a body-level `<m3e-theme>` was rejected: see the
 * design's "Out of scope" notes). */
export function mountThemeRoot(container: Element): HTMLElement {
  const root = document.createElement("m3e-theme");
  root.setAttribute("data-sb-theme-root", "");
  pinThemeAttributes(root);
  container.appendChild(root);
  return root;
}

/** Pushes the derived theme onto the mounted root's `color`/`scheme`
 * properties. */
export function applyTheme(
  themeRoot: Element,
  theme: AppChrome["theme"],
): void {
  (themeRoot as any).color = theme.color;
  (themeRoot as any).scheme = theme.scheme;
}

export function useAppChrome(
  client: ChromeClient,
  viewState: AppViewState,
): AppChrome {
  // Kebab push item: `undefined` until the (async) first read resolves,
  // re-read after every toggle; `togglePush` flashes its own outcome.
  const [pushState, setPushState] = useState<PushState | undefined>();
  const [pushPending, setPushPending] = useState(false);
  // 3.0 owns light/dark through themes-as-pages (`client.spaceTheme`); the
  // `<m3e-theme>` scheme follows whatever scheme the active theme shows.
  const [scheme, setScheme] = useState(client.spaceTheme.scheme);
  useEffect(() => {
    const unsubscribe = client.spaceTheme.onChange((theme) =>
      setScheme(theme.scheme),
    );
    // The first theme may have been applied between the render that read
    // the scheme and this subscription.
    setScheme(client.spaceTheme.scheme);
    return unsubscribe;
  }, []);
  useEffect(() => {
    void readPushState(client.bootConfig).then(setPushState);
  }, []);

  // `<m3e-theme>`'s color seed. Read once on mount and again whenever a
  // space style finishes loading (`loadCustomStyles` sets `customStyles`
  // after the `#custom-styles` stylesheet is in the DOM) -- a space style
  // overriding `--ui-accent-color` only takes effect on the *next* read of
  // the computed value, not retroactively on an already-read one.
  const [accent, setAccent] = useState(FALLBACK_ACCENT);
  useEffect(() => {
    const computed = getComputedStyle(
      document.documentElement,
    ).getPropertyValue("--ui-accent-color");
    setAccent(accentSeed(computed, FALLBACK_ACCENT));
  }, [viewState.uiOptions.customStyles]);

  // Narrow-screen layout, live: rotating the phone or resizing re-derives.
  const [narrow, setNarrow] = useState(
    () => globalThis.matchMedia?.(MOBILE_MEDIA_QUERY).matches ?? false,
  );
  useEffect(() => {
    const mql = globalThis.matchMedia?.(MOBILE_MEDIA_QUERY);
    if (!mql) return;
    const onChange = (ev: MediaQueryListEvent) => setNarrow(ev.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const onPushClick = () => {
    setPushPending(true);
    void togglePush(client)
      .then(() => readPushState(client.bootConfig))
      .then(setPushState)
      .finally(() => setPushPending(false));
  };

  const isReadOnly =
    viewState.uiOptions.forcedROMode || client.bootConfig.readOnly;

  const actions: ChromeActions = {
    navigateHome: viewState.commands.has("Navigate: Home")
      ? () => void client.runCommandByName("Navigate: Home")
      : undefined,
    openPageNavigator: () => void client.startPageNavigate("page"),
    openConfig: () => void client.navigate({ path: "CONFIG.md" }),
    toggleReadOnly: viewState.commands.has("Editor: Toggle Read Only Mode")
      ? () => void client.runCommandByName("Editor: Toggle Read Only Mode")
      : undefined,
    togglePush: onPushClick,
    journalToday: viewState.commands.has("Journal: Today")
      ? () => void client.runCommandByName("Journal: Today")
      : undefined,
  };

  const chrome = deriveChrome({
    pageName: viewState.current
      ? getNameFromPath(viewState.current.path)
      : undefined,
    isReadOnly,
    darkMode: scheme === "dark",
    accent,
    narrow,
    push: { state: pushState, pending: pushPending },
    lastModified: client.currentPageMeta()?.lastModified,
    bodyText: computeBodyText(client),
    actions,
  });

  useLayoutEffect(() => {
    const themeRoot = document.querySelector("[data-sb-theme-root]");
    if (themeRoot) applyTheme(themeRoot, chrome.theme);
  }, [chrome.theme.color, chrome.theme.scheme]);

  return chrome;
}
