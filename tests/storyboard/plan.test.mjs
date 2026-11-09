import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  STORYBOARD_PLANNER,
  STORYBOARD_SCHEMA,
  planStoryboardOk,
  runStoryboardCli,
} from "../helpers/cli.mjs";
import { makeTempDir } from "../helpers/git-fixture.mjs";
import { findUnsupportedKeywords, validate } from "../helpers/validate-schema.mjs";

test("Storyboard Schema Compatibility: uses only supported keywords", () => {
  const unsupported = findUnsupportedKeywords(STORYBOARD_SCHEMA);
  assert.deepEqual(unsupported, [], `unsupported keywords: ${unsupported.join(", ")}`);
});

// Sample valid inputs
const mockReleaseAnalysis = {
  schema_version: "1.0.0",
  tool: { name: "release-analyzer", version: "0.1.0" },
  repository: { shallow: false },
  range: {
    from: { input: "v1.0.0", sha: "0123456789abcdef0123456789abcdef01234567" },
    to: { input: "v1.1.0", sha: "89abcdef0123456789abcdef0123456789abcdef" },
    base_sha: "0123456789abcdef0123456789abcdef01234567",
    from_is_ancestor_of_to: true,
    commit_count: 2,
    commits_included: 2,
    complete: true,
  },
  commits: [],
  files: [],
  totals: {
    files_changed: 2,
    insertions: 50,
    deletions: 10,
    binary_files: 0,
    by_status: { added: 1, modified: 1, deleted: 0, renamed: 0, copied: 0, type_changed: 0 },
    by_category: { source: 2, test: 0, docs: 0, config: 0, ci: 0, asset: 0, lockfile: 0, generated: 0, other: 0 },
  },
  areas: [],
  candidate_features: [
    {
      id: "cf-1",
      title: "Add CSV Export",
      confidence: "high",
      reasons: ["conventional_commit_feat"],
      commit_shas: ["89abcdef0123456789abcdef0123456789abcdef"],
      paths: ["src/export.js"],
      paths_truncated: false,
      pr_refs: [42],
    },
  ],
  excluded: { sensitive_paths: 0 },
  warnings: [],
  limitations: [],
};

const mockEvidenceManifest = {
  schema_version: "1.0.0",
  tool: { name: "evidence-ingester", version: "0.1.0" },
  evidence_root: "evidence",
  items: [
    {
      id: "ev-1",
      path: "evidence/export.png",
      media_type: "image",
      format: "png",
      size_bytes: 12040,
      sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      review_status: "approved",
      contains_sensitive_data_reviewed: true,
      width: 1920,
      height: 1080,
      duration_seconds: null,
      is_duplicate: false,
      duplicate_of: null,
      description: "Screenshot of CSV export button in action",
      related_release: {
        candidate_feature_id: "cf-1",
      },
    },
  ],
  totals: {
    total_files: 1,
    valid_items: 1,
    duplicate_items: 0,
    images: 1,
    videos: 0,
    total_bytes: 12040,
  },
  warnings: [],
};

test("CLI: argument parsing & validation", () => {
  // Missing required arguments
  let res = runStoryboardCli([]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /MISSING_ARGUMENT/);

  res = runStoryboardCli(["--release", "rel.json"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /MISSING_ARGUMENT/);

  // Unknown option
  res = runStoryboardCli(["--release", "rel.json", "--evidence", "ev.json", "--unknown"]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Unknown option/);

  // Help flag
  res = runStoryboardCli(["--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /Usage: node scripts\/storyboard\/plan\.mjs/);
});

test("CLI: missing input files or invalid JSON", () => {
  const dir = makeTempDir("storyboard-missing-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");

    let res = runStoryboardCli(["--release", relFile, "--evidence", evFile]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /FILE_NOT_FOUND/);

    // Malformed JSON
    writeFileSync(relFile, "{ invalid json", "utf8");
    writeFileSync(evFile, "{}", "utf8");

    res = runStoryboardCli(["--release", relFile, "--evidence", evFile]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /INVALID_JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Planning: deterministic output with explicit evidence match", () => {
  const dir = makeTempDir("storyboard-explicit-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const outFile = path.join(dir, "storyboard.json");

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");

    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--out", outFile,
      "--allow-out-in-repo"
    );

    assert.equal(json.schema_version, "1.0.0");
    assert.equal(json.metadata.title, "What's New: Release Highlights");
    assert.equal(json.review_summary.status, "pending_review");
    assert.equal(json.review_summary.render_ready, false);
    assert.equal(json.review_summary.total_scenes, 3); // Hook + Feature + Outro
    assert.equal(json.review_summary.scenes_with_evidence, 1);
    assert.equal(json.review_summary.unresolved_evidence_count, 0);
    assert.equal(json.review_summary.approval_blockers.length, 0);

    const featScene = json.scenes.find((s) => s.id === "scene-2");
    assert.ok(featScene);
    assert.equal(featScene.purpose, "feature_proof");
    assert.equal(featScene.visual_source, "genuine_evidence");
    assert.equal(featScene.evidence_refs[0].evidence_id, "ev-1");
    assert.equal(featScene.evidence_refs[0].relation_type, "explicit_match");
    assert.equal(featScene.evidence_sufficiency, "sufficient");
    assert.equal(featScene.claims[0].text, "Add CSV Export");
    assert.equal(featScene.claims[0].is_grounded, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Planning: never guesses association based solely on filename similarity", () => {
  const dir = makeTempDir("storyboard-no-guess-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");

    const evidenceWithoutLink = {
      ...mockEvidenceManifest,
      items: [
        {
          id: "ev-1",
          path: "evidence/add-csv-export.png", // has matching filename keywords but NO explicit link
          media_type: "image",
          format: "png",
          size_bytes: 12040,
          sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          review_status: "approved",
          contains_sensitive_data_reviewed: true,
          width: 1920,
          height: 1080,
          duration_seconds: null,
          is_duplicate: false,
          duplicate_of: null,
        },
      ],
    };

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(evidenceWithoutLink, null, 2), "utf8");

    const res = runStoryboardCli(["--release", relFile, "--evidence", evFile]);
    assert.equal(res.status, 0);
    const json = res.json();
    const errs = validate(STORYBOARD_SCHEMA, json);
    assert.deepEqual(errs, []);

    // The feature scene must NOT bind ev-1 purely by keyword
    const featScene = json.scenes.find((s) => s.id === "scene-2");
    assert.ok(featScene);
    assert.equal(featScene.evidence_refs.length, 0);
    assert.equal(featScene.evidence_sufficiency, "insufficient");
    assert.equal(featScene.visual_source, "text_card");
    assert.equal(json.review_summary.unresolved_evidence_count, 1);
    assert.equal(json.review_summary.approval_blockers.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Planning: supporting path overlap creates supporting_signal with warning", () => {
  const dir = makeTempDir("storyboard-supporting-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");

    const evidenceWithFilePath = {
      ...mockEvidenceManifest,
      items: [
        {
          id: "ev-1",
          path: "evidence/test.png",
          media_type: "image",
          format: "png",
          size_bytes: 12040,
          sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          review_status: "approved",
          contains_sensitive_data_reviewed: true,
          width: 1920,
          height: 1080,
          duration_seconds: null,
          is_duplicate: false,
          duplicate_of: null,
          related_release: {
            file_paths: ["src/export.js"],
          },
        },
      ],
    };

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(evidenceWithFilePath, null, 2), "utf8");

    const json = planStoryboardOk("--release", relFile, "--evidence", evFile);

    const featScene = json.scenes.find((s) => s.id === "scene-2");
    assert.ok(featScene);
    assert.equal(featScene.evidence_refs[0].relation_type, "supporting_signal");
    assert.ok(json.warnings.some((w) => w.code === "SUPPORTING_SIGNAL_USED"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Approval workflow: rejects --approve if blockers exist; succeeds when clean", () => {
  const dir = makeTempDir("storyboard-approve-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evBlockedFile = path.join(dir, "ev_blocked.json");
    const evCleanFile = path.join(dir, "ev_clean.json");

    // Blocked: empty items
    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evBlockedFile, JSON.stringify({ ...mockEvidenceManifest, items: [] }, null, 2), "utf8");
    writeFileSync(evCleanFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");

    // 1. Trying to approve with missing evidence fails (exit 3)
    let res = runStoryboardCli(["--release", relFile, "--evidence", evBlockedFile, "--approve"]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /APPROVAL_BLOCKED/);

    // 2. Approving clean storyboard succeeds and sets render_ready: true
    res = runStoryboardCli(["--release", relFile, "--evidence", evCleanFile, "--approve"]);
    assert.equal(res.status, 0);
    const json = res.json();
    assert.equal(json.review_summary.status, "approved");
    assert.equal(json.review_summary.render_ready, true);
    for (const s of json.scenes) {
      assert.equal(s.scene_review_status, "approved");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Creative brief and brand profile customization", () => {
  const dir = makeTempDir("storyboard-brand-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const briefFile = path.join(dir, "brief.json");
    const brandFile = path.join(dir, "brand.json");

    const brief = {
      title: "Spring Release 2026",
      target_duration_seconds: 30,
      tone: "fast-paced, tech-enthusiast",
      format: "9:16",
    };
    const brand = {
      name: "Acme Cloud",
      primary_color: "#10B981",
      accent_color: "#F59E0B",
      font: "Roboto, sans-serif",
    };

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");
    writeFileSync(briefFile, JSON.stringify(brief, null, 2), "utf8");
    writeFileSync(brandFile, JSON.stringify(brand, null, 2), "utf8");

    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--brief", briefFile,
      "--brand", brandFile
    );

    assert.equal(json.metadata.title, "Spring Release 2026");
    assert.equal(json.metadata.target_duration_seconds, 30);
    assert.equal(json.metadata.format, "9:16");
    assert.equal(json.metadata.brand.name, "Acme Cloud");
    assert.equal(json.metadata.brand.primary_color, "#10B981");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Sanitization: removes control characters and bidi overrides", () => {
  const dir = makeTempDir("storyboard-sanitization-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const briefFile = path.join(dir, "brief.json");

    const dirtyBrief = {
      title: "Malicious\u202E\u0000 Title",
    };

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");
    writeFileSync(briefFile, JSON.stringify(dirtyBrief, null, 2), "utf8");

    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--brief", briefFile
    );

    assert.equal(json.metadata.title, "Malicious Title");
    assert.ok(!json.metadata.title.includes("\u202E"));
    assert.ok(!json.metadata.title.includes("\u0000"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate B: Feature scoping via --features option filters candidate features and audits exclusions", () => {
  const dir = makeTempDir("storyboard-scoping-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");

    const multiFeatureRelease = {
      ...mockReleaseAnalysis,
      candidate_features: [
        {
          id: "cf-1",
          title: "Add CSV Export",
          confidence: "high",
          reasons: ["conventional_commit_feat"],
          commit_shas: ["89abcdef0123456789abcdef0123456789abcdef"],
          paths: ["src/export.js"],
        },
        {
          id: "cf-2",
          title: "Add Hindi Localization",
          confidence: "medium",
          reasons: ["touches_source_files"],
          commit_shas: ["1111222233334444555566667777888899990000"],
          paths: ["lib/messages_hi.dart"],
        },
      ],
    };

    writeFileSync(relFile, JSON.stringify(multiFeatureRelease, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");

    // 1. Scoping to cf-1 only
    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--features", "cf-1"
    );

    assert.equal(json.review_summary.total_scenes, 3); // Hook + cf-1 + Outro
    assert.equal(json.review_summary.unresolved_evidence_count, 0);
    assert.equal(json.review_summary.approval_blockers.length, 0);

    // Verify exclusions array
    assert.ok(Array.isArray(json.exclusions));
    assert.equal(json.exclusions.length, 1);
    assert.equal(json.exclusions[0].candidate_feature_id, "cf-2");
    assert.equal(json.exclusions[0].title, "Add Hindi Localization");

    // Verify warning for exclusion
    assert.ok(json.warnings.some((w) => w.code === "FEATURE_EXCLUDED" && w.message.includes("cf-2")));

    // 2. Reject unknown feature ID
    const unknownRes = runStoryboardCli([
      "--release", relFile,
      "--evidence", evFile,
      "--features", "cf-999"
    ]);
    assert.equal(unknownRes.status, 2);
    assert.match(unknownRes.stderr, /UNKNOWN_FEATURE_ID/);

    // 3. Reject empty feature ID
    const emptyRes = runStoryboardCli([
      "--release", relFile,
      "--evidence", evFile,
      "--features", "cf-1,,cf-2"
    ]);
    assert.equal(emptyRes.status, 2);
    assert.match(emptyRes.stderr, /INVALID_ARGUMENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate D: Approval semantics with scoping — excluded features do not block approval", () => {
  const dir = makeTempDir("storyboard-approval-scoping-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");

    const multiFeatureRelease = {
      ...mockReleaseAnalysis,
      candidate_features: [
        {
          id: "cf-1",
          title: "Add CSV Export",
          confidence: "high",
          reasons: ["conventional_commit_feat"],
          commit_shas: ["89abcdef0123456789abcdef0123456789abcdef"],
          paths: ["src/export.js"],
        },
        {
          id: "cf-2",
          title: "Add Hindi Localization",
          confidence: "medium",
          reasons: ["touches_source_files"],
          commit_shas: ["1111222233334444555566667777888899990000"],
          paths: ["lib/messages_hi.dart"],
        },
      ],
    };

    // evFile only has evidence for cf-1 (ev-1)
    writeFileSync(relFile, JSON.stringify(multiFeatureRelease, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");

    // 1. Without scoping, cf-2 lacks evidence and blocks --approve
    const unscopedRes = runStoryboardCli([
      "--release", relFile,
      "--evidence", evFile,
      "--approve"
    ]);
    assert.equal(unscopedRes.status, 3);
    assert.match(unscopedRes.stderr, /APPROVAL_BLOCKED/);

    // 2. With scoping to cf-1, cf-2 is excluded and --approve succeeds!
    const scopedRes = runStoryboardCli([
      "--release", relFile,
      "--evidence", evFile,
      "--features", "cf-1",
      "--approve"
    ]);
    assert.equal(scopedRes.status, 0);
    const json = scopedRes.json();
    assert.equal(json.review_summary.status, "approved");
    assert.equal(json.review_summary.render_ready, true);
    assert.equal(json.exclusions.length, 1);
    assert.equal(json.exclusions[0].candidate_feature_id, "cf-2");

    // 3. When an included feature lacks evidence, it still blocks --approve
    const includedMissingRes = runStoryboardCli([
      "--release", relFile,
      "--evidence", evFile,
      "--features", "cf-1,cf-2",
      "--approve"
    ]);
    assert.equal(includedMissingRes.status, 3);
    assert.match(includedMissingRes.stderr, /APPROVAL_BLOCKED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate C: Marketing copy overrides via brief customize proposals while keeping claims grounded", () => {
  const dir = makeTempDir("storyboard-overrides-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const briefFile = path.join(dir, "brief.json");

    const briefWithOverrides = {
      title: "Summer 2026 Release",
      format: "9:16",
      target_duration_seconds: 20,
      hook: {
        headline: "Welcome to Next-Gen Exporting",
        on_screen_text: ["Next-Gen Exporting", "Ultra-Fast CSV Data"],
        voiceover_suggestion: "Discover lightning fast data export.",
        suggested_duration_seconds: 3.5,
      },
      feature_overrides: {
        "cf-1": {
          headline: "High-Speed CSV Engine",
          on_screen_text: ["Instant CSV Export", "Zero latency data streaming"],
          voiceover_suggestion: "Export your entire transaction ledger in one click.",
          visual_treatment: "Device frame with high-contrast glowing export pill",
          motion_style: "Dynamic pan right with speed blur accent",
          suggested_duration_seconds: 5.5,
        },
      },
      outro: {
        headline: "Try Next-Gen Export Today",
        on_screen_text: ["ShipShow Studio", "Get Started Free"],
        voiceover_suggestion: "Upgrade your team today.",
        suggested_duration_seconds: 3.0,
      },
    };

    writeFileSync(relFile, JSON.stringify(mockReleaseAnalysis, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");
    writeFileSync(briefFile, JSON.stringify(briefWithOverrides, null, 2), "utf8");

    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--brief", briefFile,
      "--features", "cf-1"
    );

    // Verify Hook
    const hookScene = json.scenes.find((s) => s.id === "scene-1");
    assert.equal(hookScene.creative_proposal.headline, "Welcome to Next-Gen Exporting");
    assert.deepEqual(hookScene.creative_proposal.on_screen_text, ["Next-Gen Exporting", "Ultra-Fast CSV Data"]);
    assert.equal(hookScene.suggested_duration_seconds, 3.5);

    // Verify Feature Scene Override
    const featScene = json.scenes.find((s) => s.id === "scene-2");
    assert.equal(featScene.creative_proposal.headline, "High-Speed CSV Engine");
    assert.deepEqual(featScene.creative_proposal.on_screen_text, ["Instant CSV Export", "Zero latency data streaming"]);
    assert.equal(featScene.creative_proposal.voiceover_suggestion, "Export your entire transaction ledger in one click.");
    assert.equal(featScene.suggested_duration_seconds, 5.5);

    // Verify factual claim remains grounded to original commit SHA
    assert.equal(featScene.claims[0].text, "Add CSV Export");
    assert.equal(featScene.claims[0].source_type, "release_commit");
    assert.equal(featScene.claims[0].source_ref, "89abcdef0123456789abcdef0123456789abcdef");
    assert.equal(featScene.claims[0].is_grounded, true);

    // Verify Outro
    const outroScene = json.scenes.find((s) => s.id === "scene-3");
    assert.equal(outroScene.creative_proposal.headline, "Try Next-Gen Export Today");
    assert.equal(outroScene.suggested_duration_seconds, 3.0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Gate C: Automatic capability deduplication consolidates identical features unless separate scenes requested", () => {
  const dir = makeTempDir("storyboard-dedupe-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const briefFile = path.join(dir, "brief.json");

    const duplicateFeatureRelease = {
      ...mockReleaseAnalysis,
      candidate_features: [
        {
          id: "cf-1",
          title: "Add CSV Export",
          confidence: "high",
          reasons: ["conventional_commit_feat"],
          commit_shas: ["89abcdef0123456789abcdef0123456789abcdef"],
          paths: ["src/export.js"],
        },
        {
          id: "cf-4",
          title: "Add CSV Export", // identical capability title
          confidence: "medium",
          reasons: ["touches_source_files"],
          commit_shas: ["4444555566667777888899990000111122223333"],
          paths: ["src/export_helper.js"],
        },
      ],
    };

    writeFileSync(relFile, JSON.stringify(duplicateFeatureRelease, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");

    // 1. By default, duplicate capabilities are consolidated into a single scene
    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile
    );

    // 3 scenes total: hook, 1 consolidated feature scene, outro
    assert.equal(json.scenes.length, 3);
    const consolidatedScene = json.scenes.find((s) => s.id === "scene-2");
    assert.equal(consolidatedScene.related_features.length, 2);
    assert.deepEqual(
      consolidatedScene.related_features.map((rf) => rf.candidate_feature_id),
      ["cf-1", "cf-4"]
    );
    assert.ok(json.warnings.some((w) => w.code === "CAPABILITY_CONSOLIDATION"));

    // 2. When separate_scenes: true is set in brief, duplicate titles produce separate scenes
    writeFileSync(briefFile, JSON.stringify({ separate_scenes: true }, null, 2), "utf8");
    const separateJson = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--brief", briefFile
    );
    assert.equal(separateJson.scenes.length, 4); // hook + 2 feature scenes + outro
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 6.3: Capability-level attribution and explicit capability exclusions", () => {
  const dir = makeTempDir("storyboard-capability-attr-");
  try {
    const relFile = path.join(dir, "rel.json");
    const evFile = path.join(dir, "ev.json");
    const briefFile = path.join(dir, "brief.json");

    const releaseData = {
      ...mockReleaseAnalysis,
      candidate_features: [
        {
          id: "cf-1",
          title: "added ASK AI, Monthly report and yearly report, shared spaces.",
          confidence: "medium",
          reasons: ["touches_source_files"],
          commit_shas: ["49092f92ed69e8edbf970a57d87a37626251711c"],
          paths: ["lib/screens/ai_insights_screen.dart"],
        },
      ],
    };

    const briefData = {
      title: "What's New in FIN OS Pro",
      format: "9:16",
      target_duration_seconds: 22,
      capability_exclusions: [
        {
          candidate_feature_id: "cf-1",
          title: "Shared Spaces",
          reason: "Excluded: Shared Spaces announced in commit diff lacks genuine UI evidence.",
        },
      ],
      feature_overrides: {
        "cf-1": [
          {
            capability: "Ask AI Financial Insights",
            headline: "Ask AI About Your Spending",
            on_screen_text: ["Ask AI Anything", "Explore spending patterns"],
            suggested_duration_seconds: 5.0,
            evidence_ids: ["ev-1"],
            claims: [
              {
                text: "Conversational query interface for spending patterns",
                source_type: "release_commit",
                source_ref: "49092f92ed69e8edbf970a57d87a37626251711c",
                is_grounded: true,
              },
            ],
          },
        ],
      },
    };

    writeFileSync(relFile, JSON.stringify(releaseData, null, 2), "utf8");
    writeFileSync(evFile, JSON.stringify(mockEvidenceManifest, null, 2), "utf8");
    writeFileSync(briefFile, JSON.stringify(briefData, null, 2), "utf8");

    const json = planStoryboardOk(
      "--release", relFile,
      "--evidence", evFile,
      "--brief", briefFile,
      "--features", "cf-1"
    );

    // Verify capability attribution on related_features
    const featScene = json.scenes.find((s) => s.id === "scene-2");
    assert.ok(featScene);
    assert.equal(featScene.related_features[0].capability, "Ask AI Financial Insights");
    assert.equal(featScene.related_features[0].candidate_feature_id, "cf-1");

    // Verify explicit exclusion of Shared Spaces
    assert.ok(json.exclusions.some((e) => e.title === "Shared Spaces" && e.candidate_feature_id === "cf-1"));
    assert.ok(json.warnings.some((w) => w.code === "CAPABILITY_EXCLUDED" && w.message.includes("Shared Spaces")));

    // Ensure Shared Spaces is never listed as an active demonstrated scene
    assert.ok(!json.scenes.some((s) => s.creative_proposal.headline.includes("Shared Spaces")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
