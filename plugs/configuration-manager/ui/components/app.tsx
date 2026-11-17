import { useCallback, useState } from "preact/hooks";
import { X } from "preact-feather";
// Tabs renders <m3e-tabs>/<m3e-tab> — see plug-api/ui/tabs.tsx.
import "@m3e/web/tabs";
import * as editor from "../../../../plug-api/syscalls/editor.ts";
import { useCfg } from "../cfg_context.tsx";
import { EditorsContext } from "../editors_context.tsx";
import { useConfigEditor } from "../use_config_editor.ts";
import { useShortcutEditor } from "../use_shortcut_editor.ts";
import { useLibrariesEditor } from "../use_libraries_editor.ts";
import { useSave } from "../use_save.ts";
import { useGlobalEscape } from "../use_global_escape.ts";
import { ConfigurationTab } from "./configuration_tab.tsx";
import { ShortcutsTab } from "./shortcuts_tab.tsx";
import { LibrariesTab } from "./libraries_tab.tsx";
import { Alert, Button, Tabs } from "@silverbulletmd/silverbullet/ui";
import type { TabId } from "../types.ts";
// `Button` renders `m3e-button` — see plug-api/ui/button.tsx's doc comment
// on why this side-effect import belongs at each DOM-side consumer, not the
// kit file itself. `Alert` renders `m3e-snackbar` (plug-api/ui/alert.tsx,
// Task D) — same convention.
import "@m3e/web/button";
// `#cfg-close` is an `m3e-icon-button` (48px touch target, state layer,
// focus ring) instead of a hand-styled `<button>`.
import "@m3e/web/icon-button";
import "@m3e/web/snackbar";

const TABS: { id: TabId; label: string }[] = [
  { id: "configuration", label: "Configuration" },
  { id: "shortcuts", label: "Keyboard Shortcuts" },
  { id: "libraries", label: "Libraries" },
];

async function close() {
  await editor.hidePanel("modal");
  await editor.focus();
}

async function openConfigPage() {
  await editor.navigate("CONFIG");
  await editor.hidePanel("modal");
  await editor.focus();
}

function Header({ tab, setTab }: { tab: TabId; setTab: (t: TabId) => void }) {
  return (
    <div id="cfg-header">
      <h1>Configuration</h1>
      <m3e-icon-button
        id="cfg-close"
        title="Close"
        aria-label="Close"
        onClick={close}
      >
        <X size={18} />
      </m3e-icon-button>
      <Tabs
        items={TABS.map((t) => ({
          label: t.label,
          active: tab === t.id,
          onSelect: () => setTab(t.id),
        }))}
      />
    </div>
  );
}

function SaveFooter({
  saving,
  save,
  error,
  dismissError,
}: {
  saving: boolean;
  save: () => void;
  error?: string;
  dismissError: () => void;
}) {
  return (
    <>
      {error && (
        <Alert variant="error" class="cfg-banner">
          <span>{error}</span>
          <Button variant="icon" title="Dismiss" onClick={dismissError}>
            <X size={14} />
          </Button>
        </Alert>
      )}
      <div id="cfg-footer">
        <a
          href="#"
          id="cfg-edit-config"
          onClick={(e) => {
            e.preventDefault();
            void openConfigPage();
          }}
        >
          Changes will be reflected in CONFIG.md
        </a>
        <Button
          id="cfg-cancel"
          disabled={saving}
          onClick={close}
          shortcut="esc"
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          id="cfg-save"
          disabled={saving}
          onClick={save}
        >
          {saving ? (
            <>
              <span class="cfg-spinner"></span>Saving…
            </>
          ) : (
            <>Save &amp; Apply</>
          )}
        </Button>
      </div>
    </>
  );
}

function LibrariesFooter() {
  return (
    <div id="cfg-footer">
      <span id="cfg-edit-config" class="lib-footer-note">
        Library changes are applied immediately.
      </span>
      <Button onClick={close} shortcut="esc">
        Close
      </Button>
    </div>
  );
}

export function App() {
  const { cfg } = useCfg();
  const config = useConfigEditor();
  const shortcuts = useShortcutEditor();
  const libraries = useLibrariesEditor(cfg.libraries);
  const {
    save,
    saving,
    error: saveError,
    dismissError,
  } = useSave(config, shortcuts);
  const [tab, setTab] = useState<TabId>(cfg.initialTab);

  useGlobalEscape(useCallback(() => close(), []));

  return (
    <EditorsContext.Provider value={{ config, shortcuts, libraries }}>
      <Header tab={tab} setTab={setTab} />
      <div id="cfg-content">
        {tab === "configuration" ? (
          <ConfigurationTab />
        ) : tab === "shortcuts" ? (
          <ShortcutsTab />
        ) : (
          <LibrariesTab />
        )}
      </div>
      {tab === "libraries" ? (
        <LibrariesFooter />
      ) : (
        <SaveFooter
          saving={saving}
          save={save}
          error={saveError}
          dismissError={dismissError}
        />
      )}
    </EditorsContext.Provider>
  );
}
