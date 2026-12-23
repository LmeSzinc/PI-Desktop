import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type PiAgentDirEnv = Record<string, string | undefined>;

/**
 * Global pi-compatible agent directory.
 *
 * `PI_CODING_AGENT_DIR` is the upstream pi CLI override for `~/.pi/agent`. A
 * `--pi-home` launch publishes it for the whole process tree, so global pi
 * files (instructions, system prompts, templates, native sessions) follow the
 * relocated profile instead of the real home directory. Callers scanning an
 * imported profile can pass explicit env/home instead of the process values.
 */
export function piAgentDir(
  env: PiAgentDirEnv = process.env,
  home: string = homedir(),
): string {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  return configured ? resolve(configured) : join(home, ".pi", "agent");
}
