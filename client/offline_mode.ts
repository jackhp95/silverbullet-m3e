/**
 * Per-client offline-mode toggle (effectful edge), exposed as the
 * "Sync: Toggle Offline Mode" command and the app-bar kebab item.
 *
 * The choice lives in this device's localStorage (see
 * `client/service_worker/sync_mode.ts`), is read into `bootConfig.syncMode` at
 * boot, and is handed to the service worker through the same `config` message
 * boot sends. The worker reacts to a mode change with a full sync cycle:
 * pulling the whole space (offline) or dropping what fell out of the working
 * set after pushing any pending edit (online).
 */
import type { NotificationType } from "@silverbulletmd/silverbullet/type/client";
import type { CommandHook } from "./plugos/hooks/command.ts";
import {
  type SyncMode,
  syncModeFrom,
  syncModeStorageKey,
} from "./service_worker/sync_mode.ts";
import type { BootConfig } from "./types/ui.ts";

export const OFFLINE_MODE_COMMAND = "Sync: Toggle Offline Mode";

export type OfflineModeDeps = {
  bootConfig: BootConfig;
  ui: {
    flashNotification(message: string, type?: NotificationType): unknown;
  };
};

const storageKey = () =>
  syncModeStorageKey(document.baseURI.replace(/\/*$/, ""));

/** The mode this device chose for this space (online unless opted in). */
export function readStoredSyncMode(): SyncMode {
  return syncModeFrom(localStorage.getItem(storageKey()));
}

function storeSyncMode(mode: SyncMode): void {
  if (mode === "offline") {
    localStorage.setItem(storageKey(), "offline");
  } else {
    localStorage.removeItem(storageKey());
  }
}

/** Whether there is a service worker whose sync the toggle could change. */
export function offlineModeAvailable(bootConfig: BootConfig): boolean {
  return !bootConfig.disableServiceWorker && !!navigator.serviceWorker;
}

async function reconfigureWorker(bootConfig: BootConfig): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  registration.active?.postMessage({ type: "config", config: bootConfig });
}

const notices: Record<SyncMode, string> = {
  offline: "Offline mode on: syncing the full space to this device.",
  online: "Offline mode off: pages now load on demand.",
};

/** Switch to `mode`, tell the worker, flash the outcome. Never throws. */
export async function setSyncMode(
  deps: OfflineModeDeps,
  mode: SyncMode,
): Promise<SyncMode> {
  if (!offlineModeAvailable(deps.bootConfig)) {
    deps.ui.flashNotification(
      "Offline mode needs the service worker, which is disabled here.",
      "error",
    );
    return syncModeFrom(deps.bootConfig.syncMode);
  }
  storeSyncMode(mode);
  deps.bootConfig.syncMode = mode;
  try {
    await reconfigureWorker(deps.bootConfig);
    deps.ui.flashNotification(notices[mode]);
  } catch (e: any) {
    deps.ui.flashNotification(
      `Could not reach the service worker: ${e.message}`,
      "error",
    );
  }
  return mode;
}

export function toggleOfflineMode(deps: OfflineModeDeps): Promise<SyncMode> {
  const current = syncModeFrom(deps.bootConfig.syncMode);
  return setSyncMode(deps, current === "offline" ? "online" : "offline");
}

export function registerOfflineModeCommands(
  deps: OfflineModeDeps,
  hook: CommandHook,
): void {
  hook.registerCommand({
    name: OFFLINE_MODE_COMMAND,
    run: async () => {
      await toggleOfflineMode(deps);
    },
  });
}
