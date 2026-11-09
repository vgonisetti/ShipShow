// tests/cli/shipshow.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  COMMANDS,
  USAGE,
  VERSION,
  normalizeSubcommandArgs,
  routeCommand,
} from "../../bin/shipshow.mjs";

const CLI_PATH = path.resolve(process.cwd(), "bin/shipshow.mjs");

test("CLI --version, -v, and version command print version and return 0", () => {
  for (const flag of ["--version", "-v", "version"]) {
    const res = spawnSync(process.execPath, [CLI_PATH, flag], { encoding: "utf8" });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), `shipshow v${VERSION}`);
    assert.equal(res.stderr, "");
  }
});

test("CLI --help, -h, help, and empty args print USAGE and return 0", () => {
  for (const args of [[], ["--help"], ["-h"], ["help"]]) {
    const res = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8" });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /ShipShow: Evidence-Backed Release Marketing Videos/);
    assert.match(res.stdout, /Usage: shipshow <command> \[options\]/);
    assert.equal(res.stderr, "");
  }
});

test("CLI unknown command prints error and exits with 2", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "unknown-command"], { encoding: "utf8" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Unknown command "unknown-command"/);
  assert.match(res.stderr, /Run "shipshow --help" for available commands/);
});

test("normalizeSubcommandArgs transforms legacy flags safely", () => {
  // Test render alias mappings
  const rawRenderArgs = [
    "--manifest",
    "evidence-manifest.json",
    "--manifest=another.json",
    "--out",
    "output_dir",
    "--out=custom_out",
    "--keep",
  ];
  const normalizedRender = normalizeSubcommandArgs(COMMANDS.RENDER, rawRenderArgs);
  assert.deepEqual(normalizedRender, [
    "--evidence-manifest",
    "evidence-manifest.json",
    "--evidence-manifest=another.json",
    "--output-dir",
    "output_dir",
    "--output-dir=custom_out",
    "--keep",
  ]);

  // Test plan alias mappings
  const rawPlanArgs = [
    "--evidence-manifest",
    "manifest.json",
    "--evidence-manifest=custom.json",
    "--release",
    "rel.json",
  ];
  const normalizedPlan = normalizeSubcommandArgs(COMMANDS.PLAN, rawPlanArgs);
  assert.deepEqual(normalizedPlan, [
    "--evidence",
    "manifest.json",
    "--evidence=custom.json",
    "--release",
    "rel.json",
  ]);

  // Untouched for other commands
  const otherArgs = ["--manifest", "foo.json"];
  assert.deepEqual(normalizeSubcommandArgs(COMMANDS.INGEST, otherArgs), otherArgs);
});

test("CLI doctor runs and passes on current environment", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "doctor"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /ShipShow Environment Doctor/);
  assert.match(res.stdout, /Ready to run ShipShow/);
});

test("CLI doctor --json produces valid parseable JSON", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "doctor", "--json"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(typeof parsed.allRequiredPass, "boolean");
  assert.equal(parsed.allRequiredPass, true);
  assert.ok(Array.isArray(parsed.checks));
});

test("CLI subcommands respond to --help", () => {
  const subcommands = ["analyze", "ingest", "plan", "render", "approve", "doctor", "rotate-key", "map-release"];
  for (const cmd of subcommands) {
    const res = spawnSync(process.execPath, [CLI_PATH, cmd, "--help"], { encoding: "utf8" });
    assert.equal(res.status, 0, `Command ${cmd} --help should exit with 0`);
    assert.ok(res.stdout.length > 0);
  }
});

test("CLI doctor --help prints usage and exits with 0 without running diagnostics", () => {
  const res = spawnSync(process.execPath, [CLI_PATH, "doctor", "--help"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /Usage: shipshow doctor \[options\]/);
  assert.match(res.stdout, /--json/);
  assert.doesNotMatch(res.stdout, /ShipShow Environment Doctor/);
});

test("CLI approve validates arguments and file existence", () => {
  // Missing file argument
  const resMissing = spawnSync(process.execPath, [CLI_PATH, "approve"], { encoding: "utf8" });
  assert.equal(resMissing.status, 2);
  assert.match(resMissing.stdout, /Usage: shipshow approve <storyboard\.json>/);

  // Non-existent file
  const resNotFound = spawnSync(process.execPath, [CLI_PATH, "approve", "nonexistent-storyboard.json"], {
    encoding: "utf8",
  });
  assert.equal(resNotFound.status, 3);
  assert.match(resNotFound.stderr, /Storyboard file not found/);

  // Invalid JSON file
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-approve-test-"));
  const badJson = path.join(tmpDir, "bad.json");
  fs.writeFileSync(badJson, "{ invalid json");
  try {
    const resBad = spawnSync(process.execPath, [CLI_PATH, "approve", badJson], { encoding: "utf8" });
    assert.equal(resBad.status, 3);
    assert.match(resBad.stderr, /Failed to parse storyboard JSON/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
