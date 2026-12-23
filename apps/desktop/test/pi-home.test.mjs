import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
register(pathToFileURL(join(here, "helpers/ts-import-hooks.mjs")));

const {
  applyPiHome,
  parsePiHome,
  piHomeRoots,
  resolveEffectiveRoots,
  PI_DESKTOP_MODES_DIR_ENV,
} = await import("../electron/main/pi-home.ts");

const HOME = join(tmpdir(), "pi-home-test-home");

function mockApp({ userDataDir = false } = {}) {
  const calls = { paths: [] };
  return {
    calls,
    app: {
      commandLine: { hasSwitch: (name) => name === "user-data-dir" && userDataDir },
      setPath: (name, path) => calls.paths.push([name, path]),
    },
  };
}

test("parsePiHome accepts both forms and keeps the last value", () => {
  const rootA = join(tmpdir(), "pi-home-a");
  const rootB = join(tmpdir(), "pi-home-b");
  assert.equal(parsePiHome(["node", "app"]), null);
  assert.equal(parsePiHome(["node", `--pi-home=${rootA}`]), resolve(rootA));
  assert.equal(parsePiHome(["node", "--pi-home", rootA]), resolve(rootA));
  assert.equal(parsePiHome(["node", `--pi-home=${rootA}`, "--pi-home", rootB]), resolve(rootB));
});

test("parsePiHome rejects missing, empty and relative values", () => {
  assert.throws(() => parsePiHome(["node", "--pi-home"]), /PI_HOME_INVALID/);
  assert.throws(() => parsePiHome(["node", "--pi-home="]), /PI_HOME_INVALID/);
  assert.throws(() => parsePiHome(["node", "--pi-home", "   "]), /PI_HOME_INVALID/);
  assert.throws(() => parsePiHome(["node", "--pi-home=relative/root"]), /PI_HOME_INVALID/);
});

test("piHomeRoots mirrors the existing directory names", () => {
  const root = join(tmpdir(), "pi-home-root");
  assert.deepEqual(piHomeRoots(root), {
    data: join(root, ".pi-desktop"),
    browser: join(root, "userdata"),
    agents: join(root, ".agents"),
    piAgent: join(root, ".pi", "agent"),
    piModes: join(root, ".pi", "modes"),
    updater: join(root, "updater"),
  });
});

test("without a flag or override every default is kept and nothing is published", () => {
  const resolved = resolveEffectiveRoots({ argv: ["node", "app"], env: {}, home: HOME });
  assert.equal(resolved.root, null);
  assert.deepEqual(resolved.data, { path: join(HOME, ".pi-desktop"), source: "default" });
  assert.deepEqual(resolved.agents, { path: join(HOME, ".agents"), source: "default" });
  assert.deepEqual(resolved.piAgent, { path: join(HOME, ".pi", "agent"), source: "default" });
  assert.deepEqual(resolved.piModes, { path: join(HOME, ".pi", "modes"), source: "default" });
  assert.deepEqual(resolved.updater, { path: null, source: "default" });
  assert.deepEqual(resolved.browser, { path: null, source: "default" });

  const development = resolveEffectiveRoots({
    argv: ["node", "app"],
    env: {},
    home: HOME,
    development: true,
  });
  assert.deepEqual(development.data, {
    path: join(HOME, ".pi-desktop-dev"),
    source: "default",
  });

  const env = {};
  const { app, calls } = mockApp();
  applyPiHome(resolved, app, env);
  assert.deepEqual(env, {});
  assert.deepEqual(calls.paths, []);
});

test("--pi-home points every root under one directory", () => {
  const root = join(tmpdir(), "pi-home-selected");
  const resolved = resolveEffectiveRoots({
    argv: ["node", `--pi-home=${root}`],
    env: {},
    home: HOME,
  });
  assert.equal(resolved.root, resolve(root));
  assert.deepEqual(resolved.data, { path: join(root, ".pi-desktop"), source: "cli" });
  assert.deepEqual(resolved.agents, { path: join(root, ".agents"), source: "cli" });
  assert.deepEqual(resolved.piAgent, { path: join(root, ".pi", "agent"), source: "cli" });
  assert.deepEqual(resolved.piModes, { path: join(root, ".pi", "modes"), source: "cli" });
  assert.deepEqual(resolved.updater, { path: join(root, "updater"), source: "cli" });
  assert.deepEqual(resolved.browser, { path: join(root, "userdata"), source: "cli" });
});

test("an explicit env override wins per root over --pi-home", () => {
  const root = join(tmpdir(), "pi-home-env");
  const customData = join(tmpdir(), "custom-data");
  const customModes = join(tmpdir(), "custom-modes");
  const resolved = resolveEffectiveRoots({
    argv: ["node", `--pi-home=${root}`],
    env: {
      PI_DESKTOP_DATA_DIR: customData,
      [PI_DESKTOP_MODES_DIR_ENV]: customModes,
      PI_DESKTOP_UPDATE_CACHE_DIR: "relative/cache",
    },
    home: HOME,
  });
  assert.deepEqual(resolved.data, { path: resolve(customData), source: "env" });
  assert.deepEqual(resolved.piModes, { path: resolve(customModes), source: "env" });
  assert.deepEqual(resolved.agents, { path: join(root, ".agents"), source: "cli" });
  // The updater override only accepts absolute directories, like its own resolver.
  assert.deepEqual(resolved.updater, { path: join(root, "updater"), source: "cli" });
});

test("--pi-home is mutually exclusive with --pi-managed-storage", () => {
  const root = join(tmpdir(), "pi-home-conflict");
  assert.throws(
    () =>
      resolveEffectiveRoots({
        argv: ["node", `--pi-home=${root}`, "--pi-managed-storage"],
        env: {},
        home: HOME,
      }),
    /PI_HOME_CONFLICT/,
  );
});

test("--pi-home refuses an in-app storage migration target", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-home-owner-"));
  try {
    await writeFile(join(root, ".pi-storage-owner.json"), "{}", "utf8");
    assert.throws(
      () =>
        resolveEffectiveRoots({
          argv: ["node", `--pi-home=${root}`],
          env: {},
          home: HOME,
        }),
      /PI_HOME_CONFLICT/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("applyPiHome publishes resolved roots and moves userData unless --user-data-dir wins", () => {
  const root = join(tmpdir(), "pi-home-apply");
  const resolved = resolveEffectiveRoots({
    argv: ["node", `--pi-home=${root}`],
    env: {},
    home: HOME,
  });

  const published = {};
  const first = mockApp();
  applyPiHome(resolved, first.app, published);
  assert.deepEqual(published, {
    PI_DESKTOP_DATA_DIR: join(root, ".pi-desktop"),
    PI_DESKTOP_AGENTS_DIR: join(root, ".agents"),
    PI_CODING_AGENT_DIR: join(root, ".pi", "agent"),
    [PI_DESKTOP_MODES_DIR_ENV]: join(root, ".pi", "modes"),
    PI_DESKTOP_UPDATE_CACHE_DIR: join(root, "updater"),
  });
  assert.deepEqual(first.calls.paths, [["userData", join(root, "userdata")]]);

  const withSwitch = {};
  const second = mockApp({ userDataDir: true });
  applyPiHome(resolved, second.app, withSwitch);
  assert.deepEqual(second.calls.paths, []);
  assert.equal(withSwitch.PI_DESKTOP_DATA_DIR, join(root, ".pi-desktop"));
});
