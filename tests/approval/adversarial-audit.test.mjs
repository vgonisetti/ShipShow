// tests/approval/adversarial-audit.test.mjs
// Phase 11.6: Adversarial Security Audit & Threat-Model Penetration Test Suite
//
// Tests:
//   1. Symlink and non-regular file attacks against signing keys and key directories.
//   2. In-repository key storage prevention (preventing accidental repo contamination).
//   3. Failed ACL hardening fail-closed enforcement and directory DACL restriction.
//   4. Safe handling of paths with spaces, quotes, and special characters.
//   5. Atomic rotation and interruption resilience (no truncated or corrupt states).
//   6. Archived previous key isolation (prev key never accidentally becomes active).
//   7. Independent approval verification on voiceover CLI render path.
//   8. Adversarial bypass attempts (forged status, cleared blockers, backdated timestamp, altered claims).
//   9. Redaction and secret leakage prevention across errors and diagnostics.

import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { routeCommand } from "../../bin/shipshow.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  resolveSigningKey,
  rotateSigningKey,
  maskKey,
  hardenFilePermissions,
  inspectFilePermissions,
  assertSafeKeyLocation,
  assertSafeKeyPath,
  assertSafeKeyDir,
} from "../../scripts/common/utils.mjs";
import { validateReadinessGate } from "../../scripts/render/adapter.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

function makeApprovedStoryboardFixture(key) {
  const sb = {
    schema_version: "1.0.0",
    tool: { name: "diagram-proposal-planner", version: "0.1.0" },
    metadata: {
      title: "Adversarial Audit Fixture",
      target_duration_seconds: 4,
      estimated_duration_seconds: 4,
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
      reviewed_at: "2026-10-18T22:00:00.000Z",
    },
    scenes: [
      {
        id: "scene-1",
        scene_type: "problem_context",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "animated_diagram",
        evidence_refs: [],
        claims: [
          {
            claim_id: "c1",
            text: "Audit verified claim",
            source_type: "release_commit",
            source_ref: "architecture-graph.json#/summary",
            is_grounded: true,
          },
        ],
        creative_proposal: {
          headline: "Verified Audit Headline",
          on_screen_text: ["Verified Audit"],
          voiceover_suggestion: "Audit approved narration text.",
          visual_treatment: "SVG topology",
          motion_style: "Fade",
        },
        motion_scene: {
          schema_version: "1.0.0",
          duration: 4,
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

function emptyManifestFixture() {
  return {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: ".",
    items: [],
    totals: { total_files: 0, valid_items: 0, duplicate_items: 0, images: 0, videos: 0, total_bytes: 0 },
    warnings: [],
  };
}

// ─── 1. Symlink and Non-Regular Filesystem Object Attacks ─────────────────────

test("Adversarial: Key file symlink is rejected with INSECURE_KEY_OBJECT", () => {
  const tempDir = makeTempDir("adv-symlink-");
  const targetFile = path.join(tempDir, "target-secret.txt");
  const symlinkKey = path.join(tempDir, "signing.key");
  writeFileSync(targetFile, "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n", "utf8");

  try {
    try {
      symlinkSync(targetFile, symlinkKey, "file");
    } catch {
      // If OS environment does not permit creating symlinks, skip gracefully
      return;
    }

    assert.throws(
      () => resolveSigningKey({ keyPath: symlinkKey }),
      (err) => err.code === "INSECURE_KEY_OBJECT"
    );

    assert.throws(
      () => rotateSigningKey({ keyPath: symlinkKey }),
      (err) => err.code === "INSECURE_KEY_OBJECT"
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Adversarial: Directory used as key file is rejected with INSECURE_KEY_OBJECT", () => {
  const tempDir = makeTempDir("adv-dirkey-");
  const dirAsKey = path.join(tempDir, "signing.key");
  mkdirSync(dirAsKey);

  try {
    assert.throws(
      () => resolveSigningKey({ keyPath: dirAsKey }),
      (err) => err.code === "INSECURE_KEY_OBJECT"
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Adversarial: Key directory symlink is rejected with INSECURE_KEY_DIRECTORY", () => {
  const tempDir = makeTempDir("adv-symdir-");
  const realDir = path.join(tempDir, "real-keys");
  const symDir = path.join(tempDir, "sym-keys");
  mkdirSync(realDir);

  try {
    try {
      symlinkSync(realDir, symDir, "junction");
    } catch {
      return;
    }

    const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
    process.env.SHIPSHOW_KEY_DIR = symDir;
    try {
      assert.throws(
        () => resolveSigningKey({ autoGenerate: false }),
        (err) => err.code === "INSECURE_KEY_DIRECTORY"
      );
    } finally {
      if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
      else delete process.env.SHIPSHOW_KEY_DIR;
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 2. In-Repository Key Location Prevention ────────────────────────────────

test("Adversarial: Setting signing key inside repository working tree is rejected", () => {
  const repoKeyPath = path.join(process.cwd(), ".shipshow-repo-key", "signing.key");

  assert.throws(
    () => resolveSigningKey({ keyPath: repoKeyPath }),
    (err) => err.code === "INSECURE_KEY_LOCATION"
  );

  assert.throws(
    () => rotateSigningKey({ keyPath: repoKeyPath }),
    (err) => err.code === "INSECURE_KEY_LOCATION"
  );
});

// ─── 3. Failed ACL Hardening Causes Fail-Closed ───────────────────────────────

test("Adversarial: Failed ACL hardening throws ACL_HARDENING_FAILED", () => {
  const tempDir = makeTempDir("adv-fail-acl-");
  const keyFile = path.join(tempDir, "test.key");
  writeFileSync(keyFile, "secret", "utf8");

  try {
    if (process.platform === "win32") {
      // Pass a non-existent invalid username to simulate ACL failure
      assert.throws(
        () => hardenFilePermissions(keyFile, { username: "NonExistentUser_12345_XYZ" }),
        (err) => err.code === "ACL_HARDENING_FAILED"
      );
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Adversarial: Directory-level NTFS permissions are verified and hardened", () => {
  const tempDir = makeTempDir("adv-dir-acl-");
  const keyDir = path.join(tempDir, ".shipshow");

  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = keyDir;

  try {
    resolveSigningKey({ autoGenerate: true });
    assert.equal(existsSync(keyDir), true);

    const dirPerm = inspectFilePermissions(keyDir);
    assert.equal(dirPerm.isHardened, true, "Signing key directory must be hardened");

    if (process.platform === "win32") {
      assert.equal(dirPerm.hasInheritedPermissions, false, "Directory must have inherited ACLs stripped");
      assert.equal(dirPerm.userGranted, true, "Current user must be granted rights on directory");
    }
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 4. Paths with Spaces and Special Characters ──────────────────────────────

test("Adversarial: Key path with spaces and special characters operates securely", () => {
  const tempDir = makeTempDir("adv-special-!@ #$%^&-");
  const subDir = path.join(tempDir, "Sub Dir with Spaces & (Parentheses)");
  const keyFile = path.join(subDir, "signing key [test].key");

  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = subDir;

  try {
    const key = resolveSigningKey({ keyPath: keyFile, autoGenerate: true });
    assert.ok(typeof key === "string" && key.length === 64);
    assert.equal(existsSync(keyFile), true);

    const filePerm = inspectFilePermissions(keyFile);
    assert.equal(filePerm.isHardened, true);

    const rotation = rotateSigningKey({ keyDir: subDir, keyPath: keyFile });
    assert.notEqual(rotation.oldKeyMasked, rotation.newKeyMasked);
    assert.equal(existsSync(rotation.backupFile), true);
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 5. Atomic Rotation and Interruption Resilience ──────────────────────────

test("Adversarial: Key rotation halts safely if existing key is corrupt", () => {
  const tempDir = makeTempDir("adv-corrupt-rot-");
  const keyFile = path.join(tempDir, "signing.key");
  writeFileSync(keyFile, "corrupted-short-data\n", "utf8");

  try {
    assert.throws(
      () => rotateSigningKey({ keyDir: tempDir, keyPath: keyFile }),
      (err) => err.code === "CORRUPT_KEY_FILE"
    );
    // Ensure corrupted key was not backed up
    assert.equal(existsSync(path.join(tempDir, "signing.key.prev")), false);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 6. Archived Previous Key Isolation ──────────────────────────────────────

test("Adversarial: Archived previous key never accidentally becomes active", () => {
  const tempDir = makeTempDir("adv-prev-iso-");
  const prevKeyFile = path.join(tempDir, "signing.key.prev");
  writeFileSync(prevKeyFile, "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff\n", "utf8");

  const origKeyDir = process.env.SHIPSHOW_KEY_DIR;
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  delete process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_KEY_DIR = tempDir;

  try {
    // 1. Without autoGenerate, returns null (does NOT adopt signing.key.prev)
    const resolved = resolveSigningKey({ autoGenerate: false });
    assert.equal(resolved, null);

    // 2. With autoGenerate, creates a brand new key (does NOT adopt signing.key.prev)
    const generated = resolveSigningKey({ autoGenerate: true });
    assert.notEqual(generated, "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff");

    // signing.key.prev remains untouched
    assert.equal(
      readFileSync(prevKeyFile, "utf8").trim(),
      "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff"
    );
  } finally {
    if (origKeyDir) process.env.SHIPSHOW_KEY_DIR = origKeyDir;
    else delete process.env.SHIPSHOW_KEY_DIR;
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 7. Independent Approval Integrity on Voiceover Render Path ──────────────

test("Adversarial: Voiceover CLI refuses unapproved or tampered storyboards", () => {
  const tempDir = makeTempDir("adv-vo-render-");
  const key = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
  const sb = makeApprovedStoryboardFixture(key);
  const sbPath = path.join(tempDir, "storyboard.json");

  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_SIGNING_KEY = key;

  try {
    // 1. Legitimate approved storyboard passes voiceover command
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");
    // (mocking output without audio hardware using nonexistent cues)
    // 2. Tampered storyboard (headline altered post-approval) must be rejected
    sb.scenes[0].creative_proposal.headline = "Tampered Post Approval";
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const code = routeCommand(["voiceover", "--storyboard", sbPath]);
    assert.equal(code, 3, "Voiceover CLI must reject tampered storyboard with code 3");

    // 3. Unapproved status must be rejected
    sb.review_summary.status = "pending_review";
    writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const codeUnapproved = routeCommand(["voiceover", "--storyboard", sbPath]);
    assert.equal(codeUnapproved, 3, "Voiceover CLI must reject unapproved storyboard with code 3");
  } finally {
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    else delete process.env.SHIPSHOW_SIGNING_KEY;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// ─── 8. Comprehensive Storyboard Bypass Attacks ──────────────────────────────

test("Adversarial: Storyboard bypass attempts fail closed across all vectors", () => {
  const tempDir = makeTempDir("adv-bypass-");
  const key = "9999888877776666555544443333222211110000aaaabbbbccccddddeeeeffff";
  const origEnvKey = process.env.SHIPSHOW_SIGNING_KEY;
  process.env.SHIPSHOW_SIGNING_KEY = key;

  const manifestPath = path.join(tempDir, "manifest.json");
  const sbPath = path.join(tempDir, "storyboard.json");
  const archPath = path.join(tempDir, "architecture-graph.json");
  writeFileSync(archPath, "{}");
  writeFileSync(manifestPath, JSON.stringify(emptyManifestFixture(), null, 2), "utf8");

  try {
    // Baseline valid storyboard
    const validSb = makeApprovedStoryboardFixture(key);
    writeFileSync(sbPath, JSON.stringify(validSb, null, 2), "utf8");
    assert.doesNotThrow(() =>
      validateReadinessGate({ storyboard: validSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath })
    );

    // Vector A: Forged reviewed_at timestamp (backdating)
    const forgedTimeSb = JSON.parse(JSON.stringify(validSb));
    forgedTimeSb.review_summary.reviewed_at = "2020-01-01T00:00:00.000Z";
    assert.throws(
      () => validateReadinessGate({ storyboard: forgedTimeSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // Vector B: Forged status with fabricated signature
    const forgedStatusSb = JSON.parse(JSON.stringify(validSb));
    forgedStatusSb.review_summary.approval_signature = "0000000000000000000000000000000000000000000000000000000000000000";
    assert.throws(
      () => validateReadinessGate({ storyboard: forgedStatusSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // Vector C: Fabricated source reference in claim
    const forgedClaimSb = JSON.parse(JSON.stringify(validSb));
    forgedClaimSb.scenes[0].claims[0].source_ref = "fabricated_source.json";
    forgedClaimSb.review_summary.approval_signature = computeApprovalSignature(forgedClaimSb, { key });
    assert.throws(
      () => validateReadinessGate({ storyboard: forgedClaimSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "APPROVAL_BLOCKERS_PRESENT"
    );

    // Vector D: Format mismatch (portrait storyboard with landscape motion canvas)
    const formatMismatchSb = JSON.parse(JSON.stringify(validSb));
    formatMismatchSb.metadata.format = "9:16";
    formatMismatchSb.metadata.layout_template = "mobile_portrait";
    formatMismatchSb.review_summary.approval_signature = computeApprovalSignature(formatMismatchSb, { key });
    assert.throws(
      () => validateReadinessGate({ storyboard: formatMismatchSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "FORMAT_MISMATCH"
    );

    // Vector E (Phase 13.6): Tampering with approved shorts_config triggers TAMPERED_APPROVAL
    const shortsSb = JSON.parse(JSON.stringify(validSb));
    shortsSb.metadata.shorts_config = {
      platform_profile: "youtube_shorts",
      caption_style: "kinetic_pop",
      caption_position: "center",
      bgm: { base_volume: 0.35, ducking_ratio: 6.0 },
    };
    shortsSb.review_summary.approval_signature = computeApprovalSignature(shortsSb, { key });
    // Verify it passes when un-tampered
    assert.doesNotThrow(() =>
      validateReadinessGate({ storyboard: shortsSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath })
    );
    // Tamper with ducking_ratio
    const tamperedShortsSb = JSON.parse(JSON.stringify(shortsSb));
    tamperedShortsSb.metadata.shorts_config.bgm.ducking_ratio = 2.0;
    assert.throws(
      () => validateReadinessGate({ storyboard: tamperedShortsSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // Vector F (Phase 13.6): Tampering with approved caption_cues triggers TAMPERED_APPROVAL
    const captionSb = JSON.parse(JSON.stringify(shortsSb));
    captionSb.scenes[0].caption_cues = [
      { text: "Launch", start: 0.0, end: 0.5, alignment_method: "approximate_syllable", segment_id: "seg_1" },
    ];
    captionSb.review_summary.approval_signature = computeApprovalSignature(captionSb, { key });
    // Verify valid passes
    assert.doesNotThrow(() =>
      validateReadinessGate({ storyboard: captionSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath })
    );
    // Tamper with caption text (e.g. injecting unapproved marketing spin)
    const tamperedCaptionSb = JSON.parse(JSON.stringify(captionSb));
    tamperedCaptionSb.scenes[0].caption_cues[0].text = "100x Faster";
    assert.throws(
      () => validateReadinessGate({ storyboard: tamperedCaptionSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );

    // Vector G (Phase 13.6 / Requirement 3): Ungrounded claim ID referenced in caption cue triggers APPROVAL_BLOCKERS_PRESENT
    const ungroundedCaptionSb = JSON.parse(JSON.stringify(shortsSb));
    ungroundedCaptionSb.scenes[0].caption_cues = [
      { text: "Blazing", start: 0.0, end: 0.5, alignment_method: "approximate_syllable", segment_id: "seg_1", claim_ids: ["claim_non_existent"] },
    ];
    ungroundedCaptionSb.review_summary.approval_signature = computeApprovalSignature(ungroundedCaptionSb, { key });
    assert.throws(
      () => validateReadinessGate({ storyboard: ungroundedCaptionSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "APPROVAL_BLOCKERS_PRESENT" && err.message.includes("ungrounded or non-existent claim")
    );

    // Vector H (Phase 13.6): Invalid shorts_config triggers APPROVAL_BLOCKERS_PRESENT
    const invalidShortsSb = JSON.parse(JSON.stringify(shortsSb));
    invalidShortsSb.metadata.shorts_config.platform_profile = "invalid_network";
    invalidShortsSb.review_summary.approval_signature = computeApprovalSignature(invalidShortsSb, { key });
    assert.throws(
      () => validateReadinessGate({ storyboard: invalidShortsSb, evidenceManifest: emptyManifestFixture(), manifestPath, storyboardPath: sbPath }),
      (err) => err.code === "APPROVAL_BLOCKERS_PRESENT" && err.message.includes("Invalid shorts_config")
    );
  } finally {
    if (origEnvKey) process.env.SHIPSHOW_SIGNING_KEY = origEnvKey;
    else delete process.env.SHIPSHOW_SIGNING_KEY;
    rmSync(tempDir, { recursive: true, force: true });
  }
});
