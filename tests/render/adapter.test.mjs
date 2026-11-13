import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  buildSceneCaptionElements,
  computeSha256,
  generateHyperframesIndexHtml,
} from "../../scripts/render/adapter.mjs";
import { computeApprovalSignature } from "../../scripts/common/utils.mjs";
import { computeCompositionHash, renderAndValidateVideo } from "../../scripts/render/video.mjs";
import { runRenderAdapterCli } from "../helpers/cli.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";

// Minimal valid 1x1 PNG fixture (68 bytes)
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function setupFixtures(tempDir) {
  const evidenceDir = path.join(tempDir, "evidence");
  mkdirSync(evidenceDir, { recursive: true });

  const shotPath = path.join(evidenceDir, "export.png");
  writeFileSync(shotPath, TINY_PNG);
  const shotSha = computeSha256(shotPath);

  const manifest = {
    schema_version: "1.0.0",
    tool: { name: "evidence-ingester", version: "0.1.0" },
    evidence_root: "evidence",
    items: [
      {
        id: "ev-1",
        path: "export.png",
        media_type: "image",
        format: "png",
        size_bytes: TINY_PNG.length,
        sha256: shotSha,
        review_status: "approved",
        contains_sensitive_data_reviewed: true,
        width: 1,
        height: 1,
        duration_seconds: null,
        is_duplicate: false,
        duplicate_of: null,
        description: "Export screenshot",
        related_release: { candidate_feature_id: "cf-1" },
      },
    ],
    totals: {
      total_files: 1,
      valid_items: 1,
      duplicate_items: 0,
      images: 1,
      videos: 0,
      total_bytes: TINY_PNG.length,
    },
    warnings: [],
  };

  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Spring Release",
      target_duration_seconds: 15,
      estimated_duration_seconds: 15,
      tone: "fast",
      format: "16:9",
      brand: {
        name: "Acme",
        primary_color: "#4F46E5",
        accent_color: "#06B6D4",
        font: "Inter, sans-serif",
      },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 2,
      scenes_with_evidence: 1,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 3,
        visual_source: "motion_graphic",
        evidence_refs: [],
        related_features: [],
        claims: [
          { claim_id: "claim-1", text: "Spring Release", source_type: "user_brief", source_ref: "brief.title", is_grounded: true },
        ],
        creative_proposal: {
          headline: "Spring Release",
          on_screen_text: ["Spring Release"],
          voiceover_suggestion: "Welcome to Spring Release",
          visual_treatment: "Typography intro",
          motion_style: "Zoom in",
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
      {
        id: "scene-2",
        purpose: "feature_proof",
        suggested_duration_seconds: 5,
        visual_source: "genuine_evidence",
        evidence_refs: [
          {
            evidence_id: "ev-1",
            path: "evidence/export.png",
            sha256: shotSha,
            relation_type: "explicit_match",
          },
        ],
        related_features: [
          { candidate_feature_id: "cf-1", title: "Add CSV Export", commit_shas: ["0123456789abcdef0123456789abcdef01234567"] },
        ],
        claims: [
          { claim_id: "claim-2", text: "Add CSV Export", source_type: "release_commit", source_ref: "0123456789abcdef0123456789abcdef01234567", is_grounded: true },
        ],
        creative_proposal: {
          headline: "Add CSV Export",
          on_screen_text: ["Add CSV Export", "Instant one-click exports"],
          voiceover_suggestion: "Export CSVs with ease.",
          visual_treatment: "Showcase screenshot",
          motion_style: "Pan right",
        },
        evidence_sufficiency: "sufficient",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  storyboard.review_summary.approval_signature = computeApprovalSignature(storyboard);

  const manifestPath = path.join(tempDir, "evidence-manifest.json");
  const storyboardPath = path.join(tempDir, "storyboard.json");

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  writeFileSync(storyboardPath, JSON.stringify(storyboard, null, 2), "utf8");

  return {
    tempDir,
    evidenceDir,
    shotPath,
    shotSha,
    manifest,
    storyboard,
    manifestPath,
    storyboardPath,
  };
}

test("Adapter CLI: argument validation", () => {
  let res = runRenderAdapterCli([]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /MISSING_ARGUMENT/);

  res = runRenderAdapterCli(["--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /Usage: node scripts\/render\/adapter\.mjs/);

  res = runRenderAdapterCli(["--storyboard", "s.json", "--unknown"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Unknown option/);
});

test("Gate A: Unapproved storyboard rejection", () => {
  const dir = makeTempDir("adapter-unapproved-");
  try {
    const f = setupFixtures(dir);
    f.storyboard.review_summary.status = "pending_review";
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 3);
    assert.match(res.stderr, /NOT_APPROVED/);
    assert.equal(existsSync(outDir), false, "Must not create output directory when gate fails");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: render_ready false rejection", () => {
  const dir = makeTempDir("adapter-not-ready-");
  try {
    const f = setupFixtures(dir);
    f.storyboard.review_summary.render_ready = false;
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 3);
    assert.match(res.stderr, /NOT_RENDER_READY/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Approval blockers and unresolved items rejection", () => {
  const dir = makeTempDir("adapter-blockers-");
  try {
    const f = setupFixtures(dir);
    f.storyboard.review_summary.approval_blockers = ["Missing demo video"];
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    let res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /APPROVAL_BLOCKERS_PRESENT/);

    f.storyboard.review_summary.approval_blockers = [];
    f.storyboard.unresolved_items = [{ item_id: "unres-1", type: "missing_evidence", message: "unresolved", scene_id: "scene-2" }];
    f.storyboard.review_summary.approval_signature = computeApprovalSignature(f.storyboard);
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /UNRESOLVED_ITEMS_PRESENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Tampered storyboard hash rejection", () => {
  const dir = makeTempDir("adapter-tampered-storyboard-");
  try {
    const f = setupFixtures(dir);
    // Tamper hash in storyboard to fake hash, re-sign so that signature check passes and hash mismatch is verified
    f.storyboard.scenes[1].evidence_refs[0].sha256 = "0000000000000000000000000000000000000000000000000000000000000000";
    f.storyboard.review_summary.approval_signature = computeApprovalSignature(f.storyboard);
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /HASH_MISMATCH/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Tampered physical evidence file on disk rejection", () => {
  const dir = makeTempDir("adapter-tampered-disk-");
  try {
    const f = setupFixtures(dir);
    // Overwrite physical file with corrupted data
    writeFileSync(f.shotPath, Buffer.from("corrupted file bytes", "utf8"));

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /TAMPERED_EVIDENCE_FILE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Missing evidence file rejection", () => {
  const dir = makeTempDir("adapter-missing-file-");
  try {
    const f = setupFixtures(dir);
    rmSync(f.shotPath);

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /EVIDENCE_FILE_MISSING/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Unknown evidence ID in scene rejection", () => {
  const dir = makeTempDir("adapter-unknown-ev-");
  try {
    const f = setupFixtures(dir);
    f.storyboard.scenes[1].evidence_refs[0].evidence_id = "ev-999";
    f.storyboard.review_summary.approval_signature = computeApprovalSignature(f.storyboard);
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /UNKNOWN_EVIDENCE_ID/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Path traversal and escape rejection", () => {
  const dir = makeTempDir("adapter-path-traversal-");
  try {
    const f = setupFixtures(dir);
    f.manifest.items[0].path = "../../../etc/passwd";
    writeFileSync(f.manifestPath, JSON.stringify(f.manifest, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /PATH_TRAVERSAL/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate A: Output overwrite protection", () => {
  const dir = makeTempDir("adapter-overwrite-");
  try {
    const f = setupFixtures(dir);
    const outDir = path.join(dir, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "important.txt"), "preserve me", "utf8");

    // Attempting without --force-overwrite fails
    let res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /OUTPUT_DIR_EXISTS/);

    // With --force-overwrite succeeds
    res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
      "--force-overwrite",
    ]);
    assert.equal(res.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate B: --skip-render staging, brief generation, and asset isolation", () => {
  const dir = makeTempDir("adapter-staging-");
  try {
    const f = setupFixtures(dir);
    const outDir = path.join(dir, "out");

    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 0);
    assert.match(res.stdout, /Composition successfully staged/);

    // Verify staged artifacts
    assert.ok(existsSync(path.join(outDir, "shipshow-plan.md")));
    assert.ok(existsSync(path.join(outDir, "brag-plan.md")));
    assert.ok(existsSync(path.join(outDir, "composition-brief.md")));
    assert.ok(existsSync(path.join(outDir, "composition", "index.html")));

    // Verify staged evidence
    const stagedAsset = path.join(outDir, "composition", "assets", "evidence", "ev-1.png");
    assert.ok(existsSync(stagedAsset));
    assert.equal(computeSha256(stagedAsset), f.shotSha);

    // Verify brief content contains additive evidence section
    const briefContent = readFileSync(path.join(outDir, "composition-brief.md"), "utf8");
    assert.match(briefContent, /## 3\. Evidence by Scene \(Additive Extension\)/);
    assert.match(briefContent, /Evidence ID: ev-1/);
    assert.match(briefContent, /Staged Asset: assets\/evidence\/ev-1\.png/);

    // Verify no video was rendered
    assert.equal(existsSync(path.join(outDir, "shipshow.mp4")), false);
    assert.equal(existsSync(path.join(outDir, "brag.mp4")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate B: HTML & Script Injection Resistance", () => {
  const dir = makeTempDir("adapter-injection-");
  try {
    const f = setupFixtures(dir);
    f.storyboard.metadata.title = '<script>alert("xss")</script>';
    f.storyboard.scenes[0].creative_proposal.headline = '<img src=x onerror=alert("pwn")>';
    f.storyboard.review_summary.approval_signature = computeApprovalSignature(f.storyboard);
    writeFileSync(f.storyboardPath, JSON.stringify(f.storyboard, null, 2), "utf8");

    const outDir = path.join(dir, "out");
    const res = runRenderAdapterCli([
      "--storyboard", f.storyboardPath,
      "--evidence-manifest", f.manifestPath,
      "--output-dir", outDir,
      "--skip-render",
      "--allow-out-in-repo",
    ]);

    assert.equal(res.status, 0);
    const indexHtml = readFileSync(path.join(outDir, "composition", "index.html"), "utf8");

    // Raw script and onerror tags must NOT be present unescaped
    assert.equal(indexHtml.includes("<script>"), false);
    assert.equal(indexHtml.includes("<img src=x onerror"), false);
    assert.match(indexHtml, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
    assert.match(indexHtml, /&lt;img src=x onerror=alert\(&quot;pwn&quot;\)&gt;/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate C: Render failure handling", async () => {
  const { renderAndValidateVideo } = await import("../../scripts/render/adapter.mjs");
  const dir = makeTempDir("adapter-render-fail-");
  try {
    const compDir = path.join(dir, "composition");
    mkdirSync(compDir, { recursive: true });

    // Mock runner failing with exit code 1
    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: dir,
        quality: "draft",
        durationExpected: 15,
        runner: () => ({ status: 1, stderr: "Renderer error: timeout" }),
      }),
      (err) => err.code === "RENDER_FAILED"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate C: Render output file missing or empty rejection", async () => {
  const { renderAndValidateVideo } = await import("../../scripts/render/adapter.mjs");
  const dir = makeTempDir("adapter-render-empty-");
  try {
    const compDir = path.join(dir, "composition");
    mkdirSync(compDir, { recursive: true });

    // 1. Success exit but videoOutput missing
    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: dir,
        quality: "draft",
        durationExpected: 15,
        runner: () => ({ status: 0 }),
      }),
      (err) => err.code === "OUTPUT_VIDEO_MISSING"
    );

    // 2. Video exists but is 0 bytes
    writeFileSync(path.join(dir, "brag.mp4"), Buffer.alloc(0));
    assert.throws(
      () => renderAndValidateVideo({
        compDir,
        outputDir: dir,
        quality: "draft",
        durationExpected: 15,
        runner: () => ({ status: 0 }),
      }),
      (err) => err.code === "OUTPUT_VIDEO_EMPTY"
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Smoke Test: Real Hyperframes check validation on staged fixture", async () => {
  const fixtureComp = path.resolve("tests/fixtures/render-output/composition");
  if (!existsSync(fixtureComp)) return;

  const { spawnSync } = await import("node:child_process");
  const isWin = process.platform === "win32";
  const cmd = isWin ? "npx.cmd" : "npx";
  let res = spawnSync(cmd, ["hyperframes", "check", fixtureComp], {
    encoding: "utf8",
    windowsHide: true,
    shell: isWin,
  });

  if (res.status !== 0) {
    // Retry once in case Puppeteer Chromium experienced contention under concurrent test runs
    res = spawnSync(cmd, ["hyperframes", "check", fixtureComp], {
      encoding: "utf8",
      windowsHide: true,
      shell: isWin,
    });
  }

  // Verify hyperframes check passes with code 0
  assert.equal(res.status, 0, `hyperframes check failed:\n${res.error ? res.error.message : ""}\n${res.stderr || res.stdout}`);
  assert.match(res.stdout, /Check passed/);
});

test("Phase 13.2: generateHyperframesIndexHtml applies safe-zone padding and responsive scaling when shorts_config is active", () => {
  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Shorts Video",
      target_duration_seconds: 10,
      estimated_duration_seconds: 10,
      tone: "fast",
      format: "9:16",
      brand: {
        name: "Acme",
        primary_color: "#4F46E5",
        accent_color: "#06B6D4",
        font: "Inter, sans-serif",
      },
      shorts_config: {
        platform_profile: "youtube_shorts",
        caption_style: "kinetic_pop",
      },
    },
    review_summary: {
      status: "approved",
      render_ready: true,
      total_scenes: 2,
      scenes_with_evidence: 1,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [],
    },
    scenes: [
      {
        id: "scene-1",
        purpose: "hook",
        suggested_duration_seconds: 4,
        visual_source: "text_card",
        evidence_refs: [],
        related_features: [],
        claims: [{ claim_id: "c-1", text: "Intro", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: {
          headline: "Shorts Intro",
          on_screen_text: ["Shorts Intro"],
          voiceover_suggestion: "Welcome to YouTube Shorts",
          visual_treatment: "bold",
          motion_style: "pop",
        },
        evidence_sufficiency: "not_required",
        scene_review_status: "approved",
      },
      {
        id: "scene-2",
        purpose: "feature_reveal",
        suggested_duration_seconds: 6,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [{ feature_id: "f-1", capability: "Speed" }],
        claims: [{ claim_id: "c-2", text: "Speed 5x", source_type: "release_commit", source_ref: "c", is_grounded: true }],
        creative_proposal: {
          headline: "Fast Speed",
          on_screen_text: ["Fast Speed"],
          voiceover_suggestion: "See the speed",
          visual_treatment: "mockup",
          motion_style: "drift",
        },
        evidence_sufficiency: "sufficient",
        scene_review_status: "approved",
      },
    ],
    unresolved_items: [],
    warnings: [],
  };

  const stagedAssetMap = new Map([["ev-1", "evidence/ev-1.png"]]);
  const html = generateHyperframesIndexHtml(storyboard, stagedAssetMap);

  // 1. Root & scene class
  assert.match(html, /<div id="root" class="has-safe-zone"/);
  assert.match(html, /<section class="scene clip scene-card-center has-safe-zone"/);
  assert.match(html, /<section class="scene clip scene-card-app has-safe-zone"/);

  // 2. YouTube Shorts safe-zone dimensions: top 220, right 130, bottom 360, left 48 -> safeWidth: 902, safeHeight: 1340, stageHeight: 1180
  assert.match(html, /--safe-padding: 220px 130px 360px 48px;/);
  assert.match(html, /--safe-width: 902px;/);
  assert.match(html, /--safe-height: 1340px;/);
  assert.match(html, /--safe-stage-height: 1180px;/);

  // 3. Responsive mockup constraints
  assert.match(html, /style="max-width: 902px; max-height: 1180px;"/);

  // 4. Header block positioned in safe area
  assert.match(html, /top: 220px;/);
  assert.match(html, /left: 48px;/);
  assert.match(html, /right: 130px;/);
});

test("Phase 13.2: generateHyperframesIndexHtml preserves unpadded legacy styling for 16:9 and unconfigured 9:16 storyboards", () => {
  const stagedAssetMap = new Map([["ev-1", "evidence/ev-1.png"]]);

  // Unconfigured 9:16
  const unconfigured916 = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Legacy 9:16",
      target_duration_seconds: 5,
      estimated_duration_seconds: 5,
      format: "9:16",
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [],
        claims: [{ claim_id: "c-1", text: "Legacy", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: { headline: "Legacy Scene", on_screen_text: ["Legacy"] },
      },
    ],
  };

  const html916 = generateHyperframesIndexHtml(unconfigured916, stagedAssetMap);
  assert.doesNotMatch(html916, /class="has-safe-zone"/);
  assert.doesNotMatch(html916, /--safe-padding/);
  assert.doesNotMatch(html916, /--safe-stage-height/);
  assert.match(html916, /<div class="phone-mockup phone-entrance">/);
  assert.doesNotMatch(html916, /phone-mockup phone-entrance" style="max-width/);

  // Legacy 16:9
  const legacy169 = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Legacy 16:9",
      target_duration_seconds: 5,
      estimated_duration_seconds: 5,
      format: "16:9",
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [],
        claims: [{ claim_id: "c-1", text: "Landscape", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: { headline: "Landscape Scene", on_screen_text: ["Landscape"] },
      },
    ],
  };

  const html169 = generateHyperframesIndexHtml(legacy169, stagedAssetMap);
  assert.doesNotMatch(html169, /class="has-safe-zone"/);
  assert.doesNotMatch(html169, /--safe-padding/);
  assert.doesNotMatch(html169, /--safe-stage-height/);
});

test("Phase 13.4: buildSceneCaptionElements generates kinetic DOM structure, styles, and keyframes", () => {
  const scene = {
    id: "scene-test",
    suggested_duration_seconds: 5.0,
    caption_cues: [
      { text: "ShipShow", start: 0.2, end: 0.8, alignment_method: "measured", segment_id: "seg-1", claim_ids: ["claim-1"] },
      { text: "renders", start: 0.85, end: 1.3, alignment_method: "measured", segment_id: "seg-1", claim_ids: ["claim-1"] },
      { text: "kinetic", start: 1.4, end: 1.9, alignment_method: "approximate_syllable", segment_id: "seg-2", claim_ids: ["claim-1"] },
      { text: "captions", start: 1.95, end: 2.5, alignment_method: "approximate_syllable", segment_id: "seg-2", claim_ids: ["claim-1"] },
    ],
  };

  // 1. Kinetic Pop Style
  const keyframesPop = [];
  const htmlPop = buildSceneCaptionElements({
    scene,
    dur: 5.0,
    shortsConfig: { caption_style: "kinetic_pop", caption_position: "lower_third" },
    dynamicKeyframes: keyframesPop,
  });

  assert.match(htmlPop, /class="shorts-caption-container caption-style-kinetic_pop caption-pos-lower_third"/);
  assert.match(htmlPop, /class="caption-segment segment-seg-1"/);
  assert.match(htmlPop, /class="caption-segment segment-seg-2"/);
  assert.match(htmlPop, /data-claim-ids="claim-1"/);
  assert.match(htmlPop, /data-alignment="measured"/);
  assert.match(htmlPop, /data-alignment="approximate_syllable"/);
  assert.ok(keyframesPop.some((k) => k.includes("@keyframes seg-scene-test-seg-1")));
  assert.ok(keyframesPop.some((k) => k.includes("@keyframes word-scene-test-seg-1-0")));
  assert.ok(keyframesPop.some((k) => k.includes("#FACC15"))); // Gold pop color

  // 2. Karaoke Glow Style
  const keyframesGlow = [];
  const htmlGlow = buildSceneCaptionElements({
    scene,
    dur: 5.0,
    shortsConfig: { caption_style: "karaoke_glow", caption_position: "center" },
    dynamicKeyframes: keyframesGlow,
  });

  assert.match(htmlGlow, /caption-style-karaoke_glow/);
  assert.match(htmlGlow, /caption-pos-center/);
  assert.ok(keyframesGlow.some((k) => k.includes("text-shadow: 0 0 25px #3B82F6")));

  // 3. Subtle Clean Style
  const keyframesClean = [];
  const htmlClean = buildSceneCaptionElements({
    scene,
    dur: 5.0,
    shortsConfig: { caption_style: "subtle_clean", caption_position: "top" },
    dynamicKeyframes: keyframesClean,
  });

  assert.match(htmlClean, /caption-style-subtle_clean/);
  assert.match(htmlClean, /caption-pos-top/);
  assert.ok(keyframesClean.some((k) => k.includes("rgba(59, 130, 246, 0.3)")));
});

test("Phase 13.4: generateHyperframesIndexHtml injects kinetic captions into scenes with caption_cues", () => {
  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "Kinetic Shorts",
      target_duration_seconds: 8,
      estimated_duration_seconds: 8,
      format: "9:16",
      shorts_config: {
        platform_profile: "universal",
        caption_style: "kinetic_pop",
        caption_position: "lower_third",
      },
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [],
        claims: [{ claim_id: "claim-1", text: "Proof", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: { headline: "Kinetic Proof", on_screen_text: ["Kinetic Proof"] },
        caption_cues: [
          { text: "Fast", start: 0.2, end: 0.7, alignment_method: "measured", segment_id: "seg-1", claim_ids: ["claim-1"] },
          { text: "Speed", start: 0.75, end: 1.4, alignment_method: "measured", segment_id: "seg-1", claim_ids: ["claim-1"] },
        ],
      },
    ],
  };

  const stagedAssetMap = new Map([["ev-1", "evidence/ev-1.png"]]);
  const html = generateHyperframesIndexHtml(storyboard, stagedAssetMap);

  // 1. Container injected inside scene section
  assert.match(html, /<div class="shorts-caption-container caption-style-kinetic_pop caption-pos-lower_third">/);
  assert.match(html, /<div class="caption-segment segment-seg-1"/);
  assert.match(html, /<span class="caption-word word-0"/);
  assert.match(html, /<span class="caption-word word-1"/);

  // 2. CSS keyframes for word & segment
  assert.match(html, /@keyframes seg-scene-1-seg-1/);
  assert.match(html, /@keyframes word-scene-1-seg-1-0/);

  // 3. Caption styling rules present in <style>
  assert.match(html, /\.shorts-caption-container/);
  assert.match(html, /\.caption-pos-lower_third/);
  assert.match(html, /\.caption-segment/);
  assert.match(html, /\.caption-style-kinetic_pop/);
});

test("Phase 13.4: generateHyperframesIndexHtml omits caption container when caption_cues are absent", () => {
  const storyboard = {
    schema_version: "1.0.0",
    tool: { name: "storyboard-planner", version: "0.1.0" },
    metadata: {
      title: "No Captions Shorts",
      target_duration_seconds: 5,
      estimated_duration_seconds: 5,
      format: "9:16",
      shorts_config: {
        platform_profile: "universal",
      },
    },
    review_summary: { status: "approved", render_ready: true, approval_blockers: [] },
    scenes: [
      {
        id: "scene-1",
        purpose: "feature_reveal",
        suggested_duration_seconds: 5,
        visual_source: "genuine_evidence",
        evidence_refs: [{ evidence_id: "ev-1" }],
        related_features: [],
        claims: [{ claim_id: "claim-1", text: "Proof", source_type: "user_brief", source_ref: "b", is_grounded: true }],
        creative_proposal: { headline: "Proof", on_screen_text: ["Proof"] },
        // caption_cues omitted
      },
    ],
  };

  const stagedAssetMap = new Map([["ev-1", "evidence/ev-1.png"]]);
  const html = generateHyperframesIndexHtml(storyboard, stagedAssetMap);

  assert.doesNotMatch(html, /<div class="shorts-caption-container/);
  assert.doesNotMatch(html, /@keyframes seg-scene-1/);
  assert.doesNotMatch(html, /@keyframes word-scene-1/);
});

test("Render Caching: computeCompositionHash detects changes in index.html and assets", () => {
  const tempDir = makeTempDir();
  try {
    const compDir = path.join(tempDir, "comp");
    const assetsDir = path.join(compDir, "assets");
    mkdirSync(assetsDir, { recursive: true });

    writeFileSync(path.join(compDir, "index.html"), "<html>1</html>");
    writeFileSync(path.join(assetsDir, "pic.png"), Buffer.from("data1"));

    const hash1 = computeCompositionHash(compDir);
    assert.equal(typeof hash1, "string");
    assert.equal(hash1.length, 64);

    // Identical files produce identical hash
    const hash1b = computeCompositionHash(compDir);
    assert.equal(hash1, hash1b);

    // Modifying asset changes hash
    writeFileSync(path.join(assetsDir, "pic.png"), Buffer.from("data2"));
    const hash2 = computeCompositionHash(compDir);
    assert.notEqual(hash1, hash2);

    // Modifying index.html changes hash
    writeFileSync(path.join(compDir, "index.html"), "<html>2</html>");
    const hash3 = computeCompositionHash(compDir);
    assert.notEqual(hash2, hash3);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Render Caching & Media Export: renderAndValidateVideo reuses cache and exports GIF/WebM", () => {
  const tempDir = makeTempDir();
  try {
    const compDir = path.join(tempDir, "comp");
    const outDir = path.join(tempDir, "out");
    const cacheDir = path.join(tempDir, "cache");
    mkdirSync(compDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(compDir, "index.html"), "<html><body>Ready</body></html>");

    let hyperframesCallCount = 0;
    const mockRunner = (args, opts) => {
      hyperframesCallCount++;
      const target = args[args.indexOf("--output") + 1];
      writeFileSync(target, Buffer.from("DUMMY_MP4_VIDEO_BYTES_FOR_TEST"));
      return { status: 0, stdout: "Mock render complete" };
    };

    let ffmpegCallCount = 0;
    const mockFfmpegRunner = (args) => {
      ffmpegCallCount++;
      const target = args[args.length - 1];
      writeFileSync(target, Buffer.from("MOCK_EXPORTED_DATA"));
      return { status: 0, stdout: "Mock ffmpeg complete" };
    };

    // First render: cache miss, invokes hyperframes
    const res1 = renderAndValidateVideo({
      compDir,
      outputDir: outDir,
      quality: "draft",
      durationExpected: 5,
      runner: mockRunner,
      ffmpegRunner: mockFfmpegRunner,
      cacheDir,
      useCache: true,
      exportGif: true,
      exportWebm: true,
    });

    assert.equal(hyperframesCallCount, 1);
    assert.equal(res1.cacheHit, false);
    assert.ok(existsSync(res1.videoOutput));
    assert.ok(existsSync(path.join(outDir, "shipshow.gif")));
    assert.ok(existsSync(path.join(outDir, "shipshow.webm")));

    // Clean output directory but keep cache
    rmSync(path.join(outDir, "shipshow.mp4"));
    rmSync(path.join(outDir, "shipshow.gif"));
    rmSync(path.join(outDir, "shipshow.webm"));

    // Second render with same composition: cache hit, skips hyperframes runner
    const res2 = renderAndValidateVideo({
      compDir,
      outputDir: outDir,
      quality: "draft",
      durationExpected: 5,
      runner: mockRunner,
      ffmpegRunner: mockFfmpegRunner,
      cacheDir,
      useCache: true,
      exportGif: true,
    });

    assert.equal(hyperframesCallCount, 1); // Not incremented!
    assert.equal(res2.cacheHit, true);
    assert.ok(existsSync(res2.videoOutput));
    assert.ok(existsSync(path.join(outDir, "shipshow.gif")));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});





