// tests/approval/approval-integrity.test.mjs
// Phase 11.3: Approval Integrity and Claim-Grounding Audit Test Suite.
//
// Covers all 7 audit scenarios:
//   1. Draft with unresolved claim-review blockers cannot be approved.
//   2. Clearing approval_blockers in JSON does not bypass approval (derived blockers enforced).
//   3. Setting render_ready: true and status: approved directly is rejected without valid signature.
//   4. Missing or changed evidence fails closed (HASH_MISMATCH / TAMPERED_EVIDENCE_FILE).
//   5. Modifying a storyboard post-approval invalidates approval (TAMPERED_APPROVAL).
//   6. Fabricated or missing claim source references fail closed.
//   7. Legitimately reviewed storyboard approves cleanly and renders successfully.
//   8. Landscape and portrait formats are validated independently (FORMAT_MISMATCH).

import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { routeCommand } from "../../bin/shipshow.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  deriveApprovalBlockers,
  computeSha256,
} from "../../scripts/common/utils.mjs";
import { validateReadinessGate } from "../../scripts/render/adapter.mjs";
import { runRenderAdapterCli } from "../helpers/cli.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

const FIXTURES_DIR = path.resolve("tests/fixtures/approval-integrity");

function readFixture(filename) {
  const filePath = path.join(FIXTURES_DIR, filename);
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function emptyManifest() {
  return {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: ".",
    items: [],
    totals: { total_files: 0, valid_items: 0, duplicate_items: 0, images: 0, videos: 0, total_bytes: 0 },
    warnings: [],
  };
}

// ─── Scenario 1: Draft with unresolved claim-review blockers ──────────────────

test("Scenario 1: Draft with unresolved claim-review blockers cannot be approved", () => {
  const dir = makeTempDir("phase11-sc1-");
  try {
    const sb = readFixture("scenario_1_draft_unresolved_claim_blockers.json");
    const sbPath = path.join(dir, "storyboard.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // Attempt shipshow approve
    const exitCode = routeCommand(["approve", sbPath, "--allow-out-in-repo"]);
    assert.equal(exitCode, 3, "shipshow approve must exit with code 3 (APPROVAL_BLOCKED)");

    // Verify storyboard was NOT approved
    const after = JSON.parse(readFileSync(sbPath, "utf8"));
    assert.equal(after.review_summary.status, "pending_review");
    assert.equal(after.review_summary.render_ready, false);

    // Attempt render via readiness gate
    assert.throws(
      () => validateReadinessGate({
        storyboard: after,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath: path.join(dir, "manifest.json"),
      }),
      (err) => err.code === "NOT_APPROVED" || /pending_review/.test(err.message)
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 2: Draft with approval_blockers manually cleared ────────────────

test("Scenario 2: Draft with approval_blockers cleared to [] is rejected via derived blockers", () => {
  const dir = makeTempDir("phase11-sc2-");
  try {
    const sb = readFixture("scenario_2_bypass_cleared_blockers.json");
    const sbPath = path.join(dir, "storyboard.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // User maliciously set approval_blockers = []
    assert.equal(sb.review_summary.approval_blockers.length, 0);

    // Attempt shipshow approve
    const exitCode = routeCommand(["approve", sbPath, "--allow-out-in-repo"]);
    assert.equal(exitCode, 3, "shipshow approve must reject ungrounded claims even if approval_blockers is empty");

    // Verify derived blockers caught the ungrounded claim and unresolved item
    const derived = deriveApprovalBlockers(sb);
    assert.ok(derived.length >= 2, "deriveApprovalBlockers must derive blockers from actual content");
    assert.ok(derived.some((b) => b.includes("ungrounded claim")));
    assert.ok(derived.some((b) => b.includes("Unresolved item")));

    // Verify file remains unapproved
    const after = JSON.parse(readFileSync(sbPath, "utf8"));
    assert.equal(after.review_summary.status, "pending_review");
    assert.equal(after.review_summary.render_ready, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 3: Draft with render_ready manually set to true ─────────────────

test("Scenario 3: Draft with forged render_ready: true and status: approved is rejected without seal", () => {
  const dir = makeTempDir("phase11-sc3-");
  try {
    const sb = readFixture("scenario_3_bypass_forged_render_ready.json");
    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");

    // File asserts status: approved and render_ready: true
    assert.equal(sb.review_summary.status, "approved");
    assert.equal(sb.review_summary.render_ready, true);
    assert.equal(sb.review_summary.approval_signature, undefined);

    // Readiness gate must fail closed because cryptographic seal is missing
    assert.throws(
      () => validateReadinessGate({
        storyboard: sb,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath,
      }),
      (err) => err.code === "MISSING_APPROVAL_SIGNATURE"
    );

    // Verify via CLI adapter runner
    const res = runRenderAdapterCli([
      "--storyboard", sbPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /MISSING_APPROVAL_SIGNATURE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 4: Changed or tampered evidence fails closed ────────────────────

test("Scenario 4: Changed or tampered evidence file fails closed with hash mismatch", () => {
  const dir = makeTempDir("phase11-sc4-");
  try {
    const sb = readFixture("scenario_4_tampered_evidence_changed.json");
    sb.review_summary.approval_signature = computeApprovalSignature(sb);
    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");

    // Write physical file on disk with different content
    const proofFile = path.join(dir, "proof.png");
    writeFileSync(proofFile, Buffer.from("TAMPERED_IMAGE_CONTENT"));

    const manifest = {
      schema_version: "1.0.0",
      tool: { name: "evidence-ingester", version: "0.1.0" },
      evidence_root: ".",
      items: [
        {
          id: "ev-proof-1",
          path: "proof.png",
          media_type: "image",
          format: "png",
          size_bytes: 22,
          sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        },
      ],
      totals: { total_files: 1, valid_items: 1, duplicate_items: 0, images: 1, videos: 0, total_bytes: 22 },
      warnings: [],
    };

    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    // Must fail closed because disk hash differs from manifest and storyboard
    assert.throws(
      () => validateReadinessGate({
        storyboard: sb,
        evidenceManifest: manifest,
        storyboardPath: sbPath,
        manifestPath,
      }),
      (err) => err.code === "TAMPERED_EVIDENCE_FILE"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 5: Storyboard modified post-approval ───────────────────────────

test("Scenario 5: Modifying an approved storyboard invalidates approval seal (TAMPERED_APPROVAL)", () => {
  const dir = makeTempDir("phase11-sc5-");
  try {
    const sb = readFixture("scenario_5_tampered_post_approval_mutation.json");
    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");

    // verifyApprovalSignature returns false because headline was altered
    assert.equal(verifyApprovalSignature(sb), false);

    // Readiness gate must reject with TAMPERED_APPROVAL
    assert.throws(
      () => validateReadinessGate({
        storyboard: sb,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath,
      }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // Verify via CLI
    const res = runRenderAdapterCli([
      "--storyboard", sbPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out"),
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /TAMPERED_APPROVAL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 6: Fabricated or missing source references ─────────────────────

test("Scenario 6: Storyboard with fabricated source references is rejected", () => {
  const dir = makeTempDir("phase11-sc6-");
  try {
    const sb = readFixture("scenario_6_fabricated_source_ref.json");
    const sbPath = path.join(dir, "storyboard.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // Attempt shipshow approve
    const exitCode = routeCommand(["approve", sbPath, "--allow-out-in-repo"]);
    assert.equal(exitCode, 3, "shipshow approve must reject fabricated source references");

    // Verify deriveApprovalBlockers detected the fabricated source
    const derived = deriveApprovalBlockers(sb, { baseDir: dir });
    assert.ok(derived.some((b) => b.includes("fabricated") || b.includes("non-existent")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 7: Valid storyboard undergoing genuine review approves cleanly ───

test("Scenario 7: Legitimate storyboard approves cleanly, receives seal, and passes readiness gate", () => {
  const dir = makeTempDir("phase11-sc7-");
  try {
    const sb = readFixture("scenario_7_valid_eligible_storyboard.json");
    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");

    // Create required source files referenced in metadata.sources
    writeFileSync(path.join(dir, "architecture-graph.json"), "{}");
    writeFileSync(path.join(dir, "diagram-proposal.json"), "{}");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");

    // Prior to approval, readiness gate rejects (pending_review)
    assert.throws(
      () => validateReadinessGate({
        storyboard: sb,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath,
      }),
      (err) => err.code === "NOT_APPROVED" || /pending_review/.test(err.message)
    );

    // Run shipshow approve
    const exitCode = routeCommand(["approve", sbPath, "--allow-out-in-repo"]);
    assert.equal(exitCode, 0, "shipshow approve must succeed on clean, eligible storyboard");

    // Verify approved state on disk
    const approved = JSON.parse(readFileSync(sbPath, "utf8"));
    assert.equal(approved.review_summary.status, "approved");
    assert.equal(approved.review_summary.render_ready, true);
    assert.equal(approved.review_summary.approval_blockers.length, 0);
    assert.ok(approved.review_summary.reviewed_at, "Must record reviewed_at timestamp");
    assert.ok(/^[0-9a-f]{64}$/.test(approved.review_summary.approval_signature), "Must record 64-char sha256 signature");

    // Cryptographic verification
    assert.equal(verifyApprovalSignature(approved), true);

    // Readiness gate succeeds without errors
    const readiness = validateReadinessGate({
      storyboard: approved,
      evidenceManifest: emptyManifest(),
      storyboardPath: sbPath,
      manifestPath,
    });
    assert.ok(readiness.verifiedEvidenceMap instanceof Map);

    // CLI adapter staging passes
    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", sbPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);
    assert.equal(res.status, 0, `Staging failed:\n${res.stderr}`);
    assert.ok(existsSync(path.join(outDir, "composition", "index.html")));

    // Save approved artifact copy to temporary directory
    writeFileSync(
      path.join(dir, "scenario_7_valid_approved_storyboard.json"),
      JSON.stringify(approved, null, 2) + "\n"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Scenario 8: Independent Landscape vs Portrait Format Invariants ───────────

test("Scenario 8: Independent format validation rejects orientation mismatches", () => {
  const dir = makeTempDir("phase11-sc8-");
  try {
    const sb = readFixture("scenario_7_valid_eligible_storyboard.json");
    // Switch storyboard format to portrait (9:16)
    sb.metadata.format = "9:16";
    sb.metadata.layout_template = "mobile_portrait";
    // But leave motion canvas as landscape (1920x1080)
    sb.scenes[0].motion_scene.canvas = { width: 1920, height: 1080, background: "#0B0F19" };
    sb.review_summary.status = "approved";
    sb.review_summary.render_ready = true;
    sb.review_summary.approval_blockers = [];
    sb.review_summary.approval_signature = computeApprovalSignature(sb);

    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");

    // Readiness gate must reject with FORMAT_MISMATCH
    assert.throws(
      () => validateReadinessGate({
        storyboard: sb,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath,
      }),
      (err) => err.code === "FORMAT_MISMATCH"
    );

    // Derived blockers also detect orientation mismatch
    const blockers = deriveApprovalBlockers(sb);
    assert.ok(blockers.some((b) => b.includes("is landscape, but storyboard format is portrait")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
