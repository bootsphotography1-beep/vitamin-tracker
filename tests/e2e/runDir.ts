import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** A unique, per-run evidence directory.
 *
 *  Capture specs must never write into an existing evidence directory: a
 *  rerun would overwrite accepted history. Every spec therefore resolves its
 *  own run directory under `<base>/<spec>/<run-id>/`, and the directory is
 *  created before the first screenshot.
 *
 *  The run id is stable within one suite invocation (so all specs of one run
 *  share it) and unique between invocations. `BLOOM_RUN_ID` pins it when a
 *  specific run must be reproduced. */
export function runDir(spec: string, base = "docs/verification/runs"): string {
  const runId = process.env.BLOOM_RUN_ID || defaultRunId();
  const dir = `${base}/${spec}/${runId}`;
  mkdirSync(resolve(dir), { recursive: true });
  return dir;
}

/** A run id that sorts chronologically and is unique per invocation. */
function defaultRunId(): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const suffix = process.env.BLOOM_RUN_SUFFIX || "";
  return `${stamp}${suffix}`;
}

/** Resolve a file path inside a run directory, creating its parent. */
export function runFile(dir: string, name: string): string {
  const path = `${dir}/${name}`;
  mkdirSync(dirname(resolve(path)), { recursive: true });
  return path;
}
