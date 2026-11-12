#!/usr/bin/env node
// scripts/ci/sync-test-count.mjs
// Verifies or synchronizes the documented test count in README.md with actual test suite execution.

import { execSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const README_PATH = path.resolve("README.md");
const TEST_COUNT_REGEX = /All \*\*(\d+)\s+tests\*\*/;

export function getActualTestCount(logOutput) {
  if (!logOutput) {
    const raw = execSync("npm test", { encoding: "utf8", env: process.env });
    logOutput = raw;
  }
  const match = logOutput.match(/(?:# tests|tests)\s+(\d+)/);
  if (!match) {
    throw new Error("Could not parse test count from test runner output.");
  }
  return parseInt(match[1], 10);
}

export function syncReadmeTestCount({ mode = "verify", logOutput = null, warnOnly = false } = {}) {
  const readmeContent = readFileSync(README_PATH, "utf8");
  const readmeMatch = readmeContent.match(TEST_COUNT_REGEX);
  const documentedCount = readmeMatch ? parseInt(readmeMatch[1], 10) : null;
  const actualCount = getActualTestCount(logOutput);

  // Write summary to GitHub Step Summary if running in GitHub Actions
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      const summary = `### Test Suite Execution Summary\n- **Total Tests Passed**: ${actualCount}\n- **Documented in README**: ${documentedCount ?? "N/A"}\n`;
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, "utf8");
    } catch {}
  }

  if (mode === "verify") {
    if (documentedCount !== actualCount) {
      const msg = `README test count mismatch: README documents ${documentedCount} tests, but test runner executed ${actualCount} tests.`;
      if (warnOnly) {
        process.stderr.write(`::warning::${msg} Run 'npm run update-test-count' to sync.\n`);
        return actualCount;
      }
      throw new Error(`${msg} Run 'npm run update-test-count' to sync.`);
    }
    process.stdout.write(`✔ README test count (${documentedCount}) matches test runner count (${actualCount}).\n`);
    return actualCount;
  }

  if (mode === "update") {
    const updated = readmeContent.replace(TEST_COUNT_REGEX, `All **${actualCount} tests**`);
    writeFileSync(README_PATH, updated, "utf8");
    process.stdout.write(`✔ README.md updated with test count: ${actualCount} (was ${documentedCount}).\n`);
    return actualCount;
  }

  throw new Error(`Invalid mode "${mode}". Use "verify" or "update".`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const mode = args.includes("--update") ? "update" : "verify";
  const warnOnly = args.includes("--warn-only");
  const fileArgIdx = args.indexOf("--from-file");
  const logOutput = fileArgIdx !== -1 && args[fileArgIdx + 1] ? readFileSync(args[fileArgIdx + 1], "utf8") : null;

  try {
    syncReadmeTestCount({ mode, logOutput, warnOnly });
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
