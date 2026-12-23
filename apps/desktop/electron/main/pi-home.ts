/**
 * `--pi-home` single-switch profile relocation.
 *
 * One command-line argument points every state root PI-Desktop owns at a
 * directory of the user's choosing. The layout below `<root>` mirrors the
 * existing per-root directory names (`.pi-desktop`, `.agents`, `.pi/agent`,
 * `.pi/modes`) and gives the two generated Electron/electron-updater folders
 * readable names (`userdata`, `updater`) instead of repeating `PI-Desktop` and
 * the builder's product string beside `.pi-desktop`.
 *
 * Resolution order per root: an explicit environment variable for that root,
 * then `--pi-home`, then the built-in default. `--pi-home` and the storage
 * manager's `--pi-managed-storage` relaunch are mutually exclusive: a profile
 * pinned by command line has no managed storage file to restart into.
 */

import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

/** Command-line switch that roots every PI-Desktop state directory under one directory. */
export const PI_HOME_FLAG = "--pi-home";
/** Environment override for the user's custom mode documents. */
export const PI_DESKTOP_MODES_DIR_ENV = "PI_DESKTOP_MODES_DIR";

const STORAGE_OWNER_MARKER = ".pi-storage-owner.json";
const INSTALLATION_DATA_DIR_NAME = ".pi-desktop";
const DEVELOPMENT_DATA_DIR_NAME = ".pi-desktop-dev";
const PI_HOME_AGENTS_DIR_NAME = ".agents";
const PI_HOME_PI_DIR_NAME = ".pi";
const PI_HOME_BROWSER_DIR_NAME = "userdata";
const PI_HOME_UPDATER_DIR_NAME = "updater";

export type PiHomeRootSource = "cli" | "env" | "default";

export type ResolvedPiHomeRoot = {
  /** Absolute directory, or `null` when the existing platform default applies. */
  path: string | null;
  source: PiHomeRootSource;
};

export type EffectivePiHome = {
  /** Value parsed from `--pi-home`, when present. */
  root: string | null;
  data: { path: string; source: PiHomeRootSource };
  agents: { path: string; source: PiHomeRootSource };
  piAgent: { path: string; source: PiHomeRootSource };
  piModes: { path: string; source: PiHomeRootSource };
  updater: ResolvedPiHomeRoot;
  browser: ResolvedPiHomeRoot;
};

export type PiHomeRoots = {
  data: string;
  browser: string;
  agents: string;
  piAgent: string;
  piModes: string;
  updater: string;
};

export type ResolveEffectiveRootsInput = {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  home: string;
  /** A development build's untouched data root keeps its separate default. */
  development?: boolean;
};

export type PiHomeApp = {
  commandLine: { hasSwitch(name: string): boolean };
  setPath(name: "userData", path: string): void;
};

/**
 * Parse `--pi-home=<dir>` / `--pi-home <dir>`. A repeated flag uses the last
 * value. Missing, empty, or relative values throw instead of falling back to
 * the default profile, because a typo must never silently write to the real
 * home directory.
 */
export function parsePiHome(argv: readonly string[]): string | null {
  let raw: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    if (argument === PI_HOME_FLAG) {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error("PI_HOME_INVALID: --pi-home requires a directory");
      }
      raw = value;
      index += 1;
      continue;
    }
    if (argument.startsWith(`${PI_HOME_FLAG}=`)) {
      raw = argument.slice(PI_HOME_FLAG.length + 1);
    }
  }
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("PI_HOME_INVALID: --pi-home requires a non-empty directory");
  }
  if (!isAbsolute(trimmed)) {
    throw new Error(`PI_HOME_INVALID: --pi-home must be an absolute path: ${raw}`);
  }
  return resolve(trimmed);
}

/** Directory names under one `--pi-home` root. */
export function piHomeRoots(root: string): PiHomeRoots {
  return {
    data: join(root, INSTALLATION_DATA_DIR_NAME),
    browser: join(root, PI_HOME_BROWSER_DIR_NAME),
    agents: join(root, PI_HOME_AGENTS_DIR_NAME),
    piAgent: join(root, PI_HOME_PI_DIR_NAME, "agent"),
    piModes: join(root, PI_HOME_PI_DIR_NAME, "modes"),
    updater: join(root, PI_HOME_UPDATER_DIR_NAME),
  };
}

function environmentPath(
  env: NodeJS.ProcessEnv,
  key: string,
  absoluteOnly: boolean,
): string | null {
  const raw = env[key]?.trim();
  if (!raw) return null;
  if (absoluteOnly && !isAbsolute(raw)) return null;
  return resolve(raw);
}

function pickRoot(
  env: NodeJS.ProcessEnv,
  envKey: string,
  piHomePath: string | undefined,
  defaultPath: string,
): { path: string; source: PiHomeRootSource } {
  const fromEnvironment = environmentPath(env, envKey, false);
  if (fromEnvironment) return { path: fromEnvironment, source: "env" };
  if (piHomePath) return { path: resolve(piHomePath), source: "cli" };
  return { path: resolve(defaultPath), source: "default" };
}

function pickOptionalRoot(
  env: NodeJS.ProcessEnv,
  envKey: string,
  piHomePath: string | undefined,
  absoluteOnly: boolean,
): ResolvedPiHomeRoot {
  const fromEnvironment = environmentPath(env, envKey, absoluteOnly);
  if (fromEnvironment) return { path: fromEnvironment, source: "env" };
  if (piHomePath) return { path: resolve(piHomePath), source: "cli" };
  return { path: null, source: "default" };
}

/**
 * Resolve every root for one launch. Pure apart from one guard: an existing
 * in-app storage migration target (`.pi-storage-owner.json`) is refused so a
 * `--pi-home` profile and the storage manager's layout never share a root.
 */
export function resolveEffectiveRoots({
  argv,
  env,
  home,
  development = false,
}: ResolveEffectiveRootsInput): EffectivePiHome {
  const root = parsePiHome(argv);
  if (root !== null) {
    if (argv.includes("--pi-managed-storage")) {
      throw new Error(
        "PI_HOME_CONFLICT: --pi-home cannot be combined with --pi-managed-storage",
      );
    }
    if (existsSync(join(root, STORAGE_OWNER_MARKER))) {
      throw new Error(
        `PI_HOME_CONFLICT: ${root} is an in-app storage migration target; choose another --pi-home directory`,
      );
    }
  }
  const roots = root === null ? null : piHomeRoots(root);
  return {
    root,
    data: pickRoot(
      env,
      "PI_DESKTOP_DATA_DIR",
      roots?.data,
      join(home, development ? DEVELOPMENT_DATA_DIR_NAME : INSTALLATION_DATA_DIR_NAME),
    ),
    agents: pickRoot(env, "PI_DESKTOP_AGENTS_DIR", roots?.agents, join(home, PI_HOME_AGENTS_DIR_NAME)),
    piAgent: pickRoot(
      env,
      "PI_CODING_AGENT_DIR",
      roots?.piAgent,
      join(home, PI_HOME_PI_DIR_NAME, "agent"),
    ),
    piModes: pickRoot(
      env,
      PI_DESKTOP_MODES_DIR_ENV,
      roots?.piModes,
      join(home, PI_HOME_PI_DIR_NAME, "modes"),
    ),
    updater: pickOptionalRoot(env, "PI_DESKTOP_UPDATE_CACHE_DIR", roots?.updater, true),
    browser: roots ? { path: resolve(roots.browser), source: "cli" } : { path: null, source: "default" },
  };
}

/**
 * Publish resolved roots to the process environment (host-core, the sidecar
 * and the plugin runtime inherit it) and move Electron's `userData` onto the
 * profile's browser directory unless an explicit `--user-data-dir` wins.
 *
 * Untouched defaults are not published: keeping the environment absent is what
 * lets the existing default-profile probes and e2e fixtures observe their own
 * conditions.
 */
export function applyPiHome(
  resolved: EffectivePiHome,
  app: PiHomeApp,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (resolved.data.source !== "default") env.PI_DESKTOP_DATA_DIR = resolved.data.path;
  if (resolved.agents.source !== "default") env.PI_DESKTOP_AGENTS_DIR = resolved.agents.path;
  if (resolved.piAgent.source !== "default") env.PI_CODING_AGENT_DIR = resolved.piAgent.path;
  if (resolved.piModes.source !== "default") env[PI_DESKTOP_MODES_DIR_ENV] = resolved.piModes.path;
  if (resolved.updater.path !== null) env.PI_DESKTOP_UPDATE_CACHE_DIR = resolved.updater.path;
  if (
    resolved.browser.path !== null &&
    !app.commandLine.hasSwitch("user-data-dir")
  ) {
    app.setPath("userData", resolved.browser.path);
  }
}
