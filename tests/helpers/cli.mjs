// Test helper: run the analyzer and evidence CLIs as child processes and validate output against schemas.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "./git-fixture.mjs";
import { validate } from "./validate-schema.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ANALYZER = path.resolve(here, "../../scripts/release/analyze.mjs");
export const EVIDENCE_INGESTER = path.resolve(here, "../../scripts/evidence/ingest.mjs");
export const STORYBOARD_PLANNER = path.resolve(here, "../../scripts/storyboard/plan.mjs");
export const SCHEMA = JSON.parse(readFileSync(path.resolve(here, "../../schemas/release-analysis.schema.json"), "utf8"));
export const EVIDENCE_SCHEMA = JSON.parse(readFileSync(path.resolve(here, "../../schemas/evidence-manifest.schema.json"), "utf8"));
export const STORYBOARD_SCHEMA = JSON.parse(readFileSync(path.resolve(here, "../../schemas/storyboard.schema.json"), "utf8"));

export function runCli(args, { cwd } = {}) {
  const result = spawnSync(process.execPath, [ANALYZER, ...args], { encoding: "utf8", env: cleanEnv(), cwd, windowsHide: true });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    json() {
      return JSON.parse(result.stdout);
    },
  };
}

/** Run against a repo, expect success, check the output against the schema, and return the parsed JSON. */
export function analyzeOk(repoDir, ...args) {
  const result = runCli(["--repo", repoDir, ...args]);
  if (result.status !== 0) throw new Error(`analyzer failed (exit ${result.status}): ${result.stderr}`);
  const json = result.json();
  const errors = validate(SCHEMA, json);
  if (errors.length > 0) throw new Error(`schema violations:\n${errors.slice(0, 10).join("\n")}`);
  return json;
}

export function runEvidenceCli(args, { cwd } = {}) {
  const result = spawnSync(process.execPath, [EVIDENCE_INGESTER, ...args], { encoding: "utf8", env: cleanEnv(), cwd, windowsHide: true });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    json() {
      return JSON.parse(result.stdout);
    },
  };
}

export function ingestEvidenceOk(...args) {
  const result = runEvidenceCli(args);
  if (result.status !== 0) throw new Error(`ingester failed (exit ${result.status}): ${result.stderr}`);
  const json = result.json();
  const errors = validate(EVIDENCE_SCHEMA, json);
  if (errors.length > 0) throw new Error(`evidence schema violations:\n${errors.slice(0, 10).join("\n")}`);
  return json;
}

export function runStoryboardCli(args, { cwd } = {}) {
  const result = spawnSync(process.execPath, [STORYBOARD_PLANNER, ...args], { encoding: "utf8", env: cleanEnv(), cwd, windowsHide: true });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    json() {
      return JSON.parse(result.stdout);
    },
  };
}

export function planStoryboardOk(...args) {
  const result = runStoryboardCli(args);
  if (result.status !== 0) throw new Error(`storyboard planner failed (exit ${result.status}): ${result.stderr}`);
  const outIdx = args.indexOf("--out");
  const rawJson = outIdx !== -1 && outIdx + 1 < args.length ? readFileSync(args[outIdx + 1], "utf8") : result.stdout;
  const json = JSON.parse(rawJson);
  const errors = validate(STORYBOARD_SCHEMA, json);
  if (errors.length > 0) throw new Error(`storyboard schema violations:\n${errors.slice(0, 10).join("\n")}`);
  return json;
}

export const RENDER_ADAPTER = path.resolve(here, "../../scripts/render/adapter.mjs");


export function runRenderAdapterCli(args, { cwd } = {}) {
  const result = spawnSync(process.execPath, [RENDER_ADAPTER, ...args], { encoding: "utf8", env: cleanEnv(), cwd, windowsHide: true });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}


