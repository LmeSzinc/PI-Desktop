import { homedir } from "node:os";
import { app } from "electron";
import { APP_ID, APP_NAME } from "@pi-desktop/shared";
import { applyDevelopmentUserData, desktopDataDir } from "./data-paths";
import { applyPiHome, resolveEffectiveRoots } from "./pi-home";
import { ignoreBrokenStdio } from "./logger";
import { hasGpuFallbackMarker } from "./renderer-crash-loop";
import { installMainProcessErrorHandlers } from "./main-process-errors";
import { applyPlatformChromiumSwitches } from "./chromium-switches";

// Complete identity and locking synchronously, before the ready promise or any writer.
ignoreBrokenStdio();
installMainProcessErrorHandlers();
export const isDevelopmentBuild = process.env.PI_DESKTOP_DEV === "1" || !app.isPackaged;

/**
 * Resolve the `--pi-home` profile before naming the app or requesting the lock.
 * A bad value or a conflicting flag exits with one readable line instead of
 * silently writing to the default profile.
 */
function resolveLaunchPiHome() {
  try {
    return resolveEffectiveRoots({
      argv: process.argv,
      env: process.env,
      home: homedir(),
      development: isDevelopmentBuild,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
    throw error;
  }
}
const effectivePiHome = resolveLaunchPiHome();
const piHomeSelected = effectivePiHome.root !== null;

app.setName(APP_NAME);
applyDevelopmentUserData(app, isDevelopmentBuild);
applyPiHome(effectivePiHome, app);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

// A managed restart inherits the root published for children, not an explicit profile override.
if (process.argv.includes("--pi-managed-storage")) delete process.env.PI_DESKTOP_DATA_DIR;
// An explicit profile (env or --pi-home) owns its complete data tree, so the
// managed storage file is neither read nor written for this launch. `--pi-home`
// keeps the per-userData single-instance lock because its browser root is
// isolated too; the bare env override keeps the existing lock-free behaviour.
export const storageOverridden = piHomeSelected || Boolean(process.env.PI_DESKTOP_DATA_DIR);
export const singleInstanceRequired = piHomeSelected || !process.env.PI_DESKTOP_DATA_DIR;
export const hasSingleInstanceLock = singleInstanceRequired ? app.requestSingleInstanceLock() : true;
export const defaultDataDir = desktopDataDir(isDevelopmentBuild);
if (!hasSingleInstanceLock) app.quit();

// Preserve the existing Chromium accessibility crash workaround before ready.
applyPlatformChromiumSwitches(app.commandLine);
// A spent renderer crash-loop fallback (#2595) also covers manual launches;
// hardware acceleration can only be disabled before ready.
if (hasGpuFallbackMarker(app.getPath("userData"))) app.disableHardwareAcceleration();
