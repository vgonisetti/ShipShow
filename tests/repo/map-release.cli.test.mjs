// tests/repo/map-release.cli.test.mjs
// CLI and end-to-end tests for ShipShow Phase 11.0 map-release command.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { validate } from "../helpers/validate-schema.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const CLI_PATH = path.resolve(ROOT, "bin/shipshow.mjs");
const MAP_RELEASE_PATH = path.resolve(ROOT, "scripts/repo/map-release.mjs");
const ARCH_SCHEMA = JSON.parse(readFileSync(path.resolve(ROOT, "schemas/architecture-graph.schema.json"), "utf8"));
const STORYBOARD_SCHEMA = JSON.parse(readFileSync(path.resolve(ROOT, "schemas/storyboard.schema.json"), "utf8"));
const SYNTHETIC_REPO = path.resolve(ROOT, "validation_run/phase_11_0/synthetic_repo");

function runMapRelease(args, { cwd = ROOT } = {}) {
  const result = spawnSync(process.execPath, [MAP_RELEASE_PATH, ...args], {
    encoding: "utf8",
    cwd,
    windowsHide: true,
  });
  return result;
}

function runShipshowCli(args, { cwd = ROOT } = {}) {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd,
    windowsHide: true,
  });
  return result;
}

test("CLI: --help displays usage information and exits with 0", () => {
  const res = runMapRelease(["--help"]);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes("Usage: shipshow map-release"));
  assert.ok(res.stdout.includes("--from <ref>"));
  assert.ok(res.stdout.includes("--out <dir>"));
});

test("CLI Subcommand: bin/shipshow.mjs routes map-release --help correctly", () => {
  const res = runShipshowCli(["map-release", "--help"]);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes("Usage: shipshow map-release"));
});

test("CLI Validation: missing required --from fails with exit code 2", () => {
  const res = runMapRelease(["--out", "tmp_out"]);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes("Option --from <ref> is required"));
});

test("CLI Validation: missing required --out fails with exit code 2", () => {
  const res = runMapRelease(["--from", "v1.0.0"]);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes("Option --out <dir> is required"));
});

test("CLI Validation: invalid --format fails with exit code 2", () => {
  const res = runMapRelease(["--from", "v1.0.0", "--out", "tmp_out", "--format", "4:3", "--allow-out-in-repo"]);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes('Option --format must be "16:9" or "9:16"'));
});

test("Path Safety: rejects output path inside repo unless --allow-out-in-repo is specified", () => {
  if (!existsSync(SYNTHETIC_REPO)) return; // Skipped if synthetic repo not created yet
  const insideOut = path.join(SYNTHETIC_REPO, "illegal_out");
  const res = runMapRelease(["--repo", SYNTHETIC_REPO, "--from", "v1.0.0", "--out", insideOut]);
  assert.equal(res.status, 2);
  assert.ok(res.stderr.includes("Refusing to write output inside repository directory"));
});

test("End-to-End: analyzes synthetic repo and generates schema-valid artifacts and pending review storyboard", () => {
  if (!existsSync(SYNTHETIC_REPO)) return;

  const tempOut = mkdtempSync(path.join(os.tmpdir(), "shipshow-map-release-e2e-"));
  try {
    const res = runMapRelease([
      "--repo",
      SYNTHETIC_REPO,
      "--from",
      "v1.0.0",
      "--to",
      "v1.1.0",
      "--out",
      tempOut,
      "--format",
      "16:9",
    ]);

    assert.equal(res.status, 0, `CLI failed with code ${res.status}: ${res.stderr}`);
    assert.ok(res.stdout.includes("Architecture analysis & draft planning complete"));

    // Check generated files
    const graphFile = path.join(tempOut, "architecture-graph.json");
    const proposalFile = path.join(tempOut, "diagram-proposal.json");
    const storyboardFile = path.join(tempOut, "draft-storyboard.json");
    const reportJsonFile = path.join(tempOut, "validation-report.json");
    const reportMdFile = path.join(tempOut, "validation-report.md");

    assert.ok(existsSync(graphFile), "architecture-graph.json exists");
    assert.ok(existsSync(proposalFile), "diagram-proposal.json exists");
    assert.ok(existsSync(storyboardFile), "draft-storyboard.json exists");
    assert.ok(existsSync(reportJsonFile), "validation-report.json exists");
    assert.ok(existsSync(reportMdFile), "validation-report.md exists");

    // Validate architecture graph against schema
    const graphJson = JSON.parse(readFileSync(graphFile, "utf8"));
    const archErrors = validate(ARCH_SCHEMA, graphJson);
    assert.deepEqual(archErrors, [], `Architecture schema errors: ${archErrors.join("\n")}`);

    // Verify multi-service extraction from synthetic repo
    assert.ok(graphJson.components.length >= 4, `Expected at least 4 components, got ${graphJson.components.length}`);
    assert.ok(graphJson.relationships.length >= 2, `Expected at least 2 relationships, got ${graphJson.relationships.length}`);

    // Validate draft storyboard against storyboard schema
    const storyboardJson = JSON.parse(readFileSync(storyboardFile, "utf8"));
    const sbErrors = validate(STORYBOARD_SCHEMA, storyboardJson);
    assert.deepEqual(sbErrors, [], `Storyboard schema errors: ${sbErrors.join("\n")}`);

    // Critical safety invariant: never approved, never render_ready
    assert.equal(storyboardJson.review_summary.status, "pending_review");
    assert.equal(storyboardJson.review_summary.render_ready, false);
    assert.ok(storyboardJson.review_summary.approval_blockers.length > 0);

    // Verify scenes embed valid motion_scene descriptors
    assert.ok(storyboardJson.scenes.length >= 2);
    for (const scene of storyboardJson.scenes) {
      assert.equal(scene.visual_source, "animated_diagram");
      assert.equal(scene.scene_review_status, "pending_review");
      assert.ok(scene.motion_scene);
      assert.equal(scene.motion_scene.schema_version, "1.0.0");
    }
  } finally {
    rmSync(tempOut, { recursive: true, force: true });
  }
});
