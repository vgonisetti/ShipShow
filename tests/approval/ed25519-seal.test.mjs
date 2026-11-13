// tests/approval/ed25519-seal.test.mjs
// Verification of Ed25519 asymmetric approval seals, key fingerprinting, and tamper-resistance.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";

import {
  computeApprovalSignature,
  verifyApprovalSignature,
  resolveSigningKeyPair,
  computePublicKeyFingerprint,
  loadAuthorizedKeys,
} from "../../scripts/common/utils.mjs";
import { validateReadinessGate } from "../../scripts/render/gate.mjs";

test("Ed25519: generates keypair and computes valid 128-char asymmetric signature", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    assert.ok(pair, "Keypair must be generated");
    assert.ok(fs.existsSync(path.join(tmpDir, "reviewer.ed25519")), "Private key must exist");
    assert.ok(fs.existsSync(path.join(tmpDir, "reviewer.pub")), "Public key must exist");
    assert.equal(pair.fingerprint.length, 64, "Fingerprint must be 64-hex chars");

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "lead-reviewer@shipshow.dev",
      key_fingerprint: pair.fingerprint,
      public_key: pair.publicKeyPem,
    };

    const sig = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "lead-reviewer@shipshow.dev",
    });

    assert.equal(sig.length, 128, "Ed25519 signature must be 128 hex characters");
    sb.review_summary.approval_signature = sig;

    const isValid = verifyApprovalSignature(sb, { keyDir: tmpDir });
    assert.equal(isValid, true, "Valid Ed25519 signature must verify successfully");

    // Verification with only the public key (no private key needed)
    const verifyPublicOnly = verifyApprovalSignature(sb, { publicKey: pair.publicKey });
    assert.equal(verifyPublicOnly, true, "Public key alone must verify Ed25519 approval signature");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: tampering with reviewer identity invalidates signature", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "genuine@example.com",
      key_fingerprint: pair.fingerprint,
      public_key: pair.publicKeyPem,
    };

    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "genuine@example.com",
    });

    assert.equal(verifyApprovalSignature(sb, { publicKey: pair.publicKey }), true);

    // Attacker modifies self-asserted reviewer string
    sb.review_summary.reviewer = "attacker@example.com";
    assert.equal(verifyApprovalSignature(sb, { publicKey: pair.publicKey }), false, "Tampered reviewer must fail verification");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: swapping public key or fingerprint invalidates signature", () => {
  const tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-a-"));
  const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-test-b-"));
  try {
    const pairA = resolveSigningKeyPair({ keyDir: tmpDirA, autoGenerate: true });
    const pairB = resolveSigningKeyPair({ keyDir: tmpDirB, autoGenerate: true });

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "alice@example.com",
      key_fingerprint: pairA.fingerprint,
      public_key: pairA.publicKeyPem,
    };

    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDirA,
      reviewer: "alice@example.com",
    });

    // Valid under key A
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairA.publicKey }), true);

    // Invalid under key B
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairB.publicKey }), false);

    // Swapping key_fingerprint to key B while leaving signature from key A fails
    sb.review_summary.key_fingerprint = pairB.fingerprint;
    assert.equal(verifyApprovalSignature(sb, { publicKey: pairA.publicKey }), false);
  } finally {
    fs.rmSync(tmpDirA, { recursive: true, force: true });
    fs.rmSync(tmpDirB, { recursive: true, force: true });
  }
});

test("Ed25519: downgrade attack prevention rejects v1-hmac when authorizedKeys or requireReviewer active", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-downgrade-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v1-hmac",
    };
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v1-hmac",
      keyDir: tmpDir,
    });

    // Valid under legacy HMAC check
    assert.equal(verifyApprovalSignature(sb, { keyDir: tmpDir }), true);

    // Creating dummy authorized_keys file
    const authKeysPath = path.join(tmpDir, "authorized_keys");
    fs.writeFileSync(authKeysPath, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 reviewer@shipshow.dev\n");

    // Must throw DOWNGRADE_ATTACK_REJECTED when authorizedKeys is active
    assert.throws(
      () => verifyApprovalSignature(sb, { authorizedKeys: authKeysPath }),
      (err) => err.code === "DOWNGRADE_ATTACK_REJECTED"
    );

    // Must throw DOWNGRADE_ATTACK_REJECTED when requireReviewer is active
    assert.throws(
      () => verifyApprovalSignature(sb, { requireReviewer: "reviewer@shipshow.dev" }),
      (err) => err.code === "DOWNGRADE_ATTACK_REJECTED"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: authorized_keys file authorizes allowed reviewers and rejects unknown ones", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-auth-"));
  try {
    const pairAlice = resolveSigningKeyPair({ keyDir: path.join(tmpDir, "alice"), autoGenerate: true });
    const pairEve = resolveSigningKeyPair({ keyDir: path.join(tmpDir, "eve"), autoGenerate: true });

    const authKeysFile = path.join(tmpDir, "authorized_keys");
    fs.writeFileSync(
      authKeysFile,
      `# Authorized Reviewers\n${pairAlice.fingerprint} alice@team.org\n`
    );

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "alice@team.org",
      key_fingerprint: pairAlice.fingerprint,
      public_key: pairAlice.publicKeyPem,
    };
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: path.join(tmpDir, "alice"),
      reviewer: "alice@team.org",
    });

    // Valid when checked against authorizedKeys
    assert.equal(verifyApprovalSignature(sb, { authorizedKeys: authKeysFile }), true);

    // Valid when requiring specific reviewer alice@team.org
    assert.equal(
      verifyApprovalSignature(sb, { authorizedKeys: authKeysFile, requireReviewer: "alice@team.org" }),
      true
    );

    // Fails when requiring a different reviewer
    assert.equal(
      verifyApprovalSignature(sb, { authorizedKeys: authKeysFile, requireReviewer: "bob@team.org" }),
      false
    );

    // Now sign with Eve's key (not in authorized_keys)
    sb.review_summary.reviewer = "eve@malicious.org";
    sb.review_summary.key_fingerprint = pairEve.fingerprint;
    sb.review_summary.public_key = pairEve.publicKeyPem;
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: path.join(tmpDir, "eve"),
      reviewer: "eve@malicious.org",
    });

    // Fails because Eve's fingerprint is not in authorized_keys
    assert.equal(verifyApprovalSignature(sb, { authorizedKeys: authKeysFile }), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: key rotation maintains verification when previous key fingerprint is kept in authorized_keys", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-rotate-"));
  try {
    // 1. Initial keypair
    const pair1 = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const fp1 = pair1.fingerprint;

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "team-lead@shipshow.dev",
      key_fingerprint: fp1,
      public_key: pair1.publicKeyPem,
    };
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "team-lead@shipshow.dev",
    });

    // 2. Rotate keys (replaces reviewer.ed25519 and reviewer.pub)
    const privPath = path.join(tmpDir, "reviewer.ed25519");
    const pubPath = path.join(tmpDir, "reviewer.pub");
    fs.unlinkSync(privPath);
    fs.unlinkSync(pubPath);
    const pair2 = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const fp2 = pair2.fingerprint;
    assert.notEqual(fp1, fp2, "New keypair must have different fingerprint");

    // 3. Authorized keys includes both old and new keys
    const authKeysFile = path.join(tmpDir, "authorized_keys");
    fs.writeFileSync(
      authKeysFile,
      `${fp1} team-lead-v1\n${fp2} team-lead-v2\n`
    );

    // Old storyboard signed with key1 still verifies under authorized_keys
    assert.equal(verifyApprovalSignature(sb, { authorizedKeys: authKeysFile }), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI: shipshow reseal upgrades v1-hmac storyboard to v2-ed25519", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reseal-test-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      total_scenes: sb.scenes.length,
      scenes_with_evidence: sb.scenes.length,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: new Date().toISOString(),
    };
    for (const sc of sb.scenes) {
      sc.scene_review_status = "approved";
    }
    // Sign with v1-hmac
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v1-hmac",
      keyDir: tmpDir,
    });
    assert.equal(sb.review_summary.approval_signature.length, 64);

    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    // Run shipshow reseal
    const cliPath = path.resolve("bin/shipshow.mjs");
    const res = spawnSync(
      process.execPath,
      [cliPath, "reseal", sbPath, "--reviewer", "auditor@corp.local", "--key-dir", tmpDir, "--allow-out-in-repo"],
      { encoding: "utf8" }
    );

    assert.equal(res.status, 0, `reseal failed: ${res.stderr}\n${res.stdout}`);
    assert.ok(res.stdout.includes("✔ Storyboard successfully re-sealed with Ed25519"));

    const resealed = JSON.parse(fs.readFileSync(sbPath, "utf8"));
    assert.equal(resealed.review_summary.seal_version, "v2-ed25519");
    assert.equal(resealed.review_summary.reviewer, "auditor@corp.local");
    assert.equal(resealed.review_summary.approval_signature.length, 128);
    assert.ok(resealed.review_summary.key_fingerprint);
    assert.ok(resealed.review_summary.public_key);

    // Verify it passes verification
    assert.equal(verifyApprovalSignature(resealed, { keyDir: tmpDir }), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI: shipshow reseal rejects unapproved or tampered storyboards", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reseal-err-"));
  try {
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "pending_review",
      render_ready: false,
      approval_blockers: [],
    };
    const sbPath = path.join(tmpDir, "storyboard.json");
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2), "utf8");

    const cliPath = path.resolve("bin/shipshow.mjs");
    const res = spawnSync(
      process.execPath,
      [cliPath, "reseal", sbPath, "--key-dir", tmpDir, "--allow-out-in-repo"],
      { encoding: "utf8" }
    );

    assert.equal(res.status, 3);
    assert.ok(res.stderr.includes("NOT_APPROVED"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: stripping seal_version or corrupting public key invalidates verification", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-strip-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    sb.review_summary = {
      status: "approved",
      render_ready: true,
      reviewed_at: new Date().toISOString(),
      seal_version: "v2-ed25519",
      reviewer: "lead@shipshow.dev",
      key_fingerprint: pair.fingerprint,
      public_key: pair.publicKeyPem,
    };
    sb.review_summary.approval_signature = computeApprovalSignature(sb, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "lead@shipshow.dev",
    });

    assert.equal(verifyApprovalSignature(sb, { keyDir: tmpDir }), true);

    // 1. Tampered seal_version to v1
    const sbTampered = JSON.parse(JSON.stringify(sb));
    sbTampered.review_summary.seal_version = "v1-hmac";
    assert.equal(verifyApprovalSignature(sbTampered, { keyDir: tmpDir }), false);

    // 2. Corrupted public key in review_summary
    const sbBadPub = JSON.parse(JSON.stringify(sb));
    sbBadPub.review_summary.public_key = pair.publicKeyPem.replace(/[A-Za-z0-9]/g, "x");
    assert.equal(verifyApprovalSignature(sbBadPub), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Ed25519: authorized_keys error conditions for missing or corrupt files", () => {
  assert.throws(
    () => loadAuthorizedKeys("non-existent-authorized-keys-file.txt"),
    (err) => err.code === "AUTHORIZED_KEYS_NOT_FOUND"
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ed25519-corrupt-auth-"));
  try {
    const corruptFile = path.join(tmpDir, "corrupt_auth_keys");
    fs.writeFileSync(corruptFile, "NOT_A_VALID_KEY_OR_FINGERPRINT reviewer@domain.com\n");
    assert.throws(
      () => loadAuthorizedKeys(corruptFile),
      (err) => err.code === "CORRUPT_AUTHORIZED_KEYS"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Readiness Gate: enforces authorized-keys and rejects v1-hmac downgrade", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-auth-keys-"));
  try {
    const pair = resolveSigningKeyPair({ keyDir: tmpDir, autoGenerate: true });
    const authKeysFile = path.join(tmpDir, "authorized_keys");
    fs.writeFileSync(authKeysFile, `${pair.fingerprint} security-lead\n`);

    const sb = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
    const manifest = JSON.parse(fs.readFileSync("tests/fixtures/evidence-manifest.json", "utf8"));

    // 1. v1-hmac storyboard must fail readiness gate with DOWNGRADE_ATTACK_REJECTED when authorizedKeysPath is set
    const sbHmac = JSON.parse(JSON.stringify(sb));
    sbHmac.review_summary = {
      status: "approved",
      render_ready: true,
      total_scenes: sb.scenes.length,
      scenes_with_evidence: sb.scenes.length,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
      reviewed_at: new Date().toISOString(),
      seal_version: "v1-hmac",
    };
    for (const sc of sbHmac.scenes) {
      sc.scene_review_status = "approved";
    }
    sbHmac.review_summary.approval_signature = computeApprovalSignature(sbHmac, {
      sealVersion: "v1-hmac",
      keyDir: tmpDir,
    });

    assert.throws(
      () => validateReadinessGate({
        storyboard: sbHmac,
        evidenceManifest: manifest,
        storyboardPath: "tests/fixtures/storyboard.json",
        manifestPath: "tests/fixtures/evidence-manifest.json",
        authorizedKeysPath: authKeysFile,
      }),
      (err) => err.code === "DOWNGRADE_ATTACK_REJECTED"
    );

    // 2. v2-ed25519 storyboard signed by security-lead passes gate
    const sbEd = JSON.parse(JSON.stringify(sbHmac));
    sbEd.review_summary.seal_version = "v2-ed25519";
    sbEd.review_summary.reviewer = "security-lead";
    sbEd.review_summary.key_fingerprint = pair.fingerprint;
    sbEd.review_summary.public_key = pair.publicKeyPem;
    sbEd.review_summary.approval_signature = computeApprovalSignature(sbEd, {
      sealVersion: "v2-ed25519",
      keyDir: tmpDir,
      reviewer: "security-lead",
    });

    const gateRes = validateReadinessGate({
      storyboard: sbEd,
      evidenceManifest: manifest,
      storyboardPath: "tests/fixtures/storyboard.json",
      manifestPath: "tests/fixtures/evidence-manifest.json",
      authorizedKeysPath: authKeysFile,
      requireReviewer: "security-lead",
    });
    assert.ok(gateRes.verifiedEvidenceMap, "Readiness gate must succeed for authorized reviewer");

    // 3. Fails when requireReviewer does not match
    assert.throws(
      () => validateReadinessGate({
        storyboard: sbEd,
        evidenceManifest: manifest,
        storyboardPath: "tests/fixtures/storyboard.json",
        manifestPath: "tests/fixtures/evidence-manifest.json",
        authorizedKeysPath: authKeysFile,
        requireReviewer: "other-reviewer",
      }),
      (err) => err.code === "TAMPERED_APPROVAL"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
