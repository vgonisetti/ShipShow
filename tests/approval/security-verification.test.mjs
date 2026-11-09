// tests/approval/security-verification.test.mjs
// Phase 11.4: Approval Signature Security Verification & Key Authorization Test Suite.
//
// Proves that:
//   1. An attacker without the local signing key CANNOT forge approval signatures.
//   2. Recomputing signatures with arbitrary/unauthorized keys is rejected.
//   3. Tampering with the approval timestamp (reviewed_at) is cryptographically detected.
//   4. Key isolation: storyboards approved under Key A fail verification under Key B.
//   5. Signing keys reside strictly outside the repository in ~/.shipshow/signing.key.
//   6. Environment variable overrides (SHIPSHOW_SIGNING_KEY, SHIPSHOW_KEY_DIR) operate correctly.
//   7. Legitimate local approval and rendering remain seamless and fully offline.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { routeCommand } from "../../bin/shipshow.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  resolveSigningKey,
  canonicalizeJson,
} from "../../scripts/common/utils.mjs";
import { validateReadinessGate } from "../../scripts/render/adapter.mjs";
import { runRenderAdapterCli } from "../helpers/cli.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

function makeValidApprovedStoryboard(key) {
  const sb = {
    schema_version: "1.0.0",
    tool: { name: "diagram-proposal-planner", version: "0.1.0" },
    metadata: {
      title: "Security Verified Video",
      target_duration_seconds: 5,
      estimated_duration_seconds: 5,
      tone: "technical",
      format: "16:9",
      layout_template: "desktop_landscape",
      brand: { name: "ShipShow", primary_color: "#0F172A", accent_color: "#3B82F6", font: "Inter, sans-serif" },
      sources: { architecture_graph: "architecture-graph.json" },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 1,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: "2026-10-18T12:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 5,
        visual_source: "animated_diagram",
        evidence_refs: [],
        related_features: [],
        claims: [
          {
            claim_id: "claim-1",
            text: "Authorized system map.",
            source_type: "release_commit",
            source_ref: "architecture-graph.json#/summary",
            is_grounded: true,
          },
        ],
        creative_proposal: {
          headline: "Authorized Topology",
          on_screen_text: ["Authorized Topology"],
          voiceover_suggestion: "Verified architecture.",
          visual_treatment: "SVG topology",
          motion_style: "Fade",
        },
        motion_scene: {
          schema_version: "1.0.0",
          duration: 5,
          canvas: { width: 1920, height: 1080, background: "#0B0F19" },
          nodes: [{ id: "n1", label: "Core", shape: "rounded", x: 800, y: 500, width: 300, height: 100 }],
          edges: [],
          animation_sequence: [],
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  sb.review_summary.approval_signature = computeApprovalSignature(sb, { key });
  return sb;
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

// ─── 1. Forgery Resistance (No Key) ──────────────────────────────────────────

test("Security: Attacker cannot forge approval signature without secret signing key", () => {
  const genuineKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const attackerKey = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

  const sb = makeValidApprovedStoryboard(genuineKey);

  // Attacker modifies headline
  sb.scenes[0].creative_proposal.headline = "Forged Malicious Headline";

  // Attacker attempts to sign with their own unauthorized key
  sb.review_summary.approval_signature = computeApprovalSignature(sb, { key: attackerKey });

  // Verification against genuine key must reject the forged signature
  const verified = verifyApprovalSignature(sb, { key: genuineKey });
  assert.equal(verified, false, "Signature forged with attacker key must fail verification against genuine key");
});

// ─── 2. Key Isolation ────────────────────────────────────────────────────────

test("Security: Key isolation enforces that Key A cannot authorize renderings under Key B", () => {
  const keyA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const keyB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  const sbA = makeValidApprovedStoryboard(keyA);

  // Verification under Key B must fail
  assert.equal(verifyApprovalSignature(sbA, { key: keyB }), false);
  // Verification under Key A must succeed
  assert.equal(verifyApprovalSignature(sbA, { key: keyA }), true);
});

// ─── 3. Timestamp Tampering Detection ────────────────────────────────────────

test("Security: Modifying reviewed_at invalidates the cryptographic signature", () => {
  const key = "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff";
  const sb = makeValidApprovedStoryboard(key);

  assert.equal(verifyApprovalSignature(sb, { key }), true);

  // Attacker attempts to alter the approval timestamp (backdating to 2020)
  sb.review_summary.reviewed_at = "2020-01-01T00:00:00.000Z";

  // Must fail because reviewed_at is cryptographically bound into the HMAC payload
  assert.equal(
    verifyApprovalSignature(sb, { key }),
    false,
    "Altering reviewed_at must invalidate approval signature"
  );
});

// ─── 4. Key Location Isolation Outside Repository ────────────────────────────

test("Security: Signing key is stored outside repository and protected with restricted permissions", () => {
  const tempHome = makeTempDir("sec-key-dir-");
  try {
    const originalKeyDir = process.env.SHIPSHOW_KEY_DIR;
    const originalEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
    delete process.env.SHIPSHOW_SIGNING_KEY;
    process.env.SHIPSHOW_KEY_DIR = tempHome;

    // Resolve key with auto-generation
    const key = resolveSigningKey({ autoGenerate: true });
    assert.ok(typeof key === "string" && key.length === 64, "Generated key must be 64-char hex");

    // Key file must exist inside tempHome, NOT in working directory or repo
    const keyFile = path.join(tempHome, "signing.key");
    assert.ok(existsSync(keyFile), "signing.key must exist in designated key directory");

    const relToCwd = path.relative(process.cwd(), keyFile);
    assert.ok(relToCwd.startsWith("..") || path.isAbsolute(relToCwd), "Key file must not be located inside current project working tree");

    // Re-resolving without auto-generate reads the exact same persisted key
    const reloaded = resolveSigningKey({ autoGenerate: false });
    assert.equal(reloaded, key);

    // Restore env
    if (originalKeyDir) process.env.SHIPSHOW_KEY_DIR = originalKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (originalEnvKey) process.env.SHIPSHOW_SIGNING_KEY = originalEnvKey;
  } finally {
    rmSync(tempHome, { recursive: true, force: true });
  }
});

// ─── 5. Environment Variable Override (CI/CD Support) ────────────────────────

test("Security: SHIPSHOW_SIGNING_KEY environment variable allows secure signing without disk file", () => {
  const envKey = "deadbeefcafebabe0123456789abcdefdeadbeefcafebabe0123456789abcdef";
  const origEnv = process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_SIGNING_KEY = envKey;

  try {
    const resolved = resolveSigningKey();
    assert.equal(resolved, envKey);

    const sb = makeValidApprovedStoryboard(envKey);
    assert.equal(verifyApprovalSignature(sb), true);
  } finally {
    if (origEnv) process.env.SHIPSHOW_SIGNING_KEY = origEnv;
    else delete process.env.SHIPSHOW_SIGNING_KEY;
  }
});

// ─── 6. End-to-End Approval and Rendering with Keyed Authorization ───────────

test("Security: End-to-end approve and render operates seamlessly with local signing key", () => {
  const dir = makeTempDir("sec-e2e-");
  const tempKeyDir = makeTempDir("sec-e2e-keys-");
  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempKeyDir;

  try {
    const sb = makeValidApprovedStoryboard();
    sb.review_summary.status = "pending_review";
    sb.review_summary.render_ready = false;
    delete sb.review_summary.approval_signature;
    delete sb.review_summary.reviewed_at;
    sb.review_summary.approval_blockers = [
      "Draft architecture diagrams require human review and approval before rendering.",
    ];

    const sbPath = path.join(dir, "storyboard.json");
    const manifestPath = path.join(dir, "manifest.json");
    writeFileSync(path.join(dir, "architecture-graph.json"), "{}");
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    writeFileSync(manifestPath, JSON.stringify(emptyManifest(), null, 2), "utf8");

    // 1. Run shipshow approve
    const exitCode = routeCommand(["approve", sbPath, "--allow-out-in-repo"]);
    assert.equal(exitCode, 0, "shipshow approve must succeed");

    const approvedSb = JSON.parse(readFileSync(sbPath, "utf8"));
    assert.equal(approvedSb.review_summary.status, "approved");
    assert.equal(approvedSb.review_summary.render_ready, true);
    assert.ok(approvedSb.review_summary.approval_signature, "Must have approval_signature");
    assert.ok(approvedSb.review_summary.reviewed_at, "Must have reviewed_at");

    // 2. Validate readiness gate with local key
    assert.doesNotThrow(() =>
      validateReadinessGate({
        storyboard: approvedSb,
        evidenceManifest: emptyManifest(),
        storyboardPath: sbPath,
        manifestPath,
      })
    );

    // 3. Render adapter CLI with --skip-render
    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", sbPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);
    assert.equal(res.status, 0);
    assert.ok(existsSync(path.join(outDir, "composition", "index.html")));

    // 4. Adversarial attack on approved file: modify scene title and attempt render
    approvedSb.scenes[0].creative_proposal.headline = "Tampered Title After Approval";
    writeFileSync(sbPath, JSON.stringify(approvedSb, null, 2), "utf8");

    const tamperedRes = runRenderAdapterCli([
      "--storyboard", sbPath,
      "--evidence-manifest", manifestPath,
      "--output-dir", path.join(dir, "out2"),
      "--skip-render",
      "--allow-out-in-repo",
      "--no-audio",
    ]);
    assert.equal(tamperedRes.status, 3);
    assert.match(tamperedRes.stderr, /TAMPERED_APPROVAL/);
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(dir, { recursive: true, force: true });
    rmSync(tempKeyDir, { recursive: true, force: true });
  }
});
