// tests/review/review-server.test.mjs
// Tests for the visual review dashboard server, CSRF protection, and in-browser approval workflow.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import {
  startReviewServer,
  resolveEvidencePath,
} from "../../scripts/review/server.mjs";
import { verifyApprovalSignature } from "../../scripts/common/utils.mjs";

test("Review Server: boots on ephemeral port and serves review dashboard HTML", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-srv-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const instance = await startReviewServer({
      storyboardPath: sbPath,
      port: 0,
      host: "127.0.0.1",
      allowOutInRepo: true,
    });

    assert.ok(instance.port > 0, "Server must allocate an ephemeral port");
    assert.ok(instance.csrfToken, "Server must generate a CSRF token");

    // 1. Test GET /
    const rootResp = await fetch(instance.url);
    assert.equal(rootResp.status, 200);
    assert.ok(rootResp.headers.get("content-type").includes("text/html"));
    const html = await rootResp.text();
    assert.ok(html.includes("ShipShow Visual Review"));
    assert.ok(html.includes(instance.csrfToken));

    // 2. Test GET /api/storyboard
    const apiResp = await fetch(`${instance.url}api/storyboard`);
    assert.equal(apiResp.status, 200);
    const apiData = await apiResp.json();
    assert.equal(apiData.storyboard.metadata.title, sb.metadata.title);
    assert.ok(apiData.reviewerInfo);

    await instance.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Review Server: serves evidence files safely and returns 404 for invalid items", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-ev-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    // Create dummy evidence file
    const evDir = path.join(tmpDir, "evidence");
    fs.mkdirSync(evDir);
    const dummyImg = path.join(evDir, "screen-1.png");
    fs.writeFileSync(dummyImg, "DUMMY_PNG_DATA", "utf8");

    // Attach to scene 1
    sb.scenes[0].evidence_id = "ev-test-1";
    sb.scenes[0].evidence_file = "evidence/screen-1.png";

    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const instance = await startReviewServer({
      storyboardPath: sbPath,
      port: 0,
      host: "127.0.0.1",
      allowOutInRepo: true,
    });

    // 1. Fetch valid evidence
    const evResp = await fetch(`${instance.url}api/evidence/ev-test-1`);
    assert.equal(evResp.status, 200);
    assert.equal(evResp.headers.get("content-type"), "image/png");
    const evBody = await evResp.text();
    assert.equal(evBody, "DUMMY_PNG_DATA");

    // 2. Unknown evidence returns 404
    const notFoundResp = await fetch(`${instance.url}api/evidence/non-existent-id`);
    assert.equal(notFoundResp.status, 404);

    await instance.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Review Server: CSRF protection enforces valid tokens for approvals", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-csrf-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const instance = await startReviewServer({
      storyboardPath: sbPath,
      port: 0,
      host: "127.0.0.1",
      allowOutInRepo: true,
    });

    // 1. Missing CSRF header
    const noCsrfResp = await fetch(`${instance.url}api/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    assert.equal(noCsrfResp.status, 403);

    // 2. Invalid CSRF header
    const badCsrfResp = await fetch(`${instance.url}api/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": "invalid-token-value",
      },
    });
    assert.equal(badCsrfResp.status, 403);

    await instance.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Review Server: approve endpoint seals storyboard with Ed25519 signature", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "review-approve-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "pending_review",
      render_ready: false,
      approval_blockers: [],
    };
    for (const sc of sb.scenes) {
      sc.scene_review_status = "pending_review";
    }

    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const instance = await startReviewServer({
      storyboardPath: sbPath,
      reviewer: "lead-reviewer@shipshow.dev",
      keyDir: tmpDir,
      port: 0,
      host: "127.0.0.1",
      allowOutInRepo: true,
    });

    // Send valid approve request
    const approveResp = await fetch(`${instance.url}api/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": instance.csrfToken,
      },
    });

    assert.equal(approveResp.status, 200);
    const approveJson = await approveResp.json();
    assert.equal(approveJson.success, true);
    assert.equal(approveJson.status, "approved");
    assert.equal(approveJson.seal_version, "v2-ed25519");
    assert.equal(approveJson.reviewer, "lead-reviewer@shipshow.dev");
    assert.ok(approveJson.key_fingerprint);

    // Verify on-disk file was updated and passes verifyApprovalSignature
    const savedSb = JSON.parse(fs.readFileSync(sbPath, "utf8"));
    assert.equal(savedSb.review_summary.status, "approved");
    assert.equal(savedSb.review_summary.render_ready, true);
    assert.equal(savedSb.review_summary.seal_version, "v2-ed25519");
    assert.equal(savedSb.review_summary.approval_signature.length, 128);

    const valid = verifyApprovalSignature(savedSb, { keyDir: tmpDir });
    assert.equal(valid, true, "Sealed storyboard must pass signature verification");

    // Test shutdown
    const shutdownResp = await fetch(`${instance.url}api/shutdown`, {
      method: "POST",
      headers: { "X-CSRF-Token": instance.csrfToken },
    });
    assert.equal(shutdownResp.status, 200);
    await instance.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI: shipshow review --help displays usage information", () => {
  const cliPath = path.resolve("bin/shipshow.mjs");
  const res = spawnSync(process.execPath, [cliPath, "review", "--help"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes("Usage: shipshow review"));
  assert.ok(res.stdout.includes("--port"));
  assert.ok(res.stdout.includes("--open"));
});
