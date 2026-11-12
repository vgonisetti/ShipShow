import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { computeSha256 } from "../../scripts/render/adapter.mjs";
import {
  analyzeOk,
  ingestEvidenceOk,
  planStoryboardOk,
  runCli,
  runEvidenceCli,
  runRenderAdapterCli,
  runStoryboardCli,
} from "../helpers/cli.mjs";
import { createRepo, makeTempDir } from "../helpers/git-fixture.mjs";

// Minimal valid PNG fixture (68 bytes)
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

test("E2E Orchestration: Happy path with spaces in path on Windows", () => {
  const dir = makeTempDir("shipshow e2e test-");
  try {
    const repoFixture = createRepo("shipshow-repo-");
    const evidenceDir = path.join(dir, "product evidence");
    const artifactsDir = path.join(dir, "build artifacts");
    const renderDir = path.join(dir, "final video render");

    mkdirSync(evidenceDir, { recursive: true });
    mkdirSync(artifactsDir, { recursive: true });

    // 1. Commit initial version and tag
    repoFixture.write("README.md", "# Initial\n");
    repoFixture.commit("Initial");
    repoFixture.git("tag", "v1.0.0");

    // 2. Commit feature and tag
    repoFixture.write("feature.js", "export const hello = true;\n");
    repoFixture.commit("feat(export): add CSV export functionality");
    repoFixture.git("tag", "v1.1.0");


    // 3. Stage real screenshot in evidence directory with companion metadata
    const shotPath = path.join(evidenceDir, "export-screen.png");
    writeFileSync(shotPath, TINY_PNG);
    const metaPath = path.join(evidenceDir, "metadata.json");
    writeFileSync(
      metaPath,
      JSON.stringify({
        "export-screen.png": {
          description: "CSV Export Interface",
          related_release: { candidate_feature_id: "cf-1" },
        },
      }),
      "utf8"
    );

    // 4. Stage 1: Analyze release
    const releaseJsonPath = path.join(artifactsDir, "release-analysis.json");
    const relRes = runCli([
      "--repo", repoFixture.dir,
      "--from", "v1.0.0",
      "--to", "v1.1.0",
      "--out", releaseJsonPath,
    ]);
    assert.equal(relRes.status, 0, `analyze.mjs failed: ${relRes.stderr}`);
    assert.ok(existsSync(releaseJsonPath));


    // 4. Stage 2: Ingest evidence
    const evidenceJsonPath = path.join(artifactsDir, "evidence-manifest.json");
    const evRes = runEvidenceCli([
      "--dir", evidenceDir,
      "--meta", metaPath,
      "--out", evidenceJsonPath,
    ]);
    assert.equal(evRes.status, 0, `ingest.mjs failed: ${evRes.stderr}`);
    assert.ok(existsSync(evidenceJsonPath));

    // 5. Stage 3: Generate storyboard
    const storyboardJsonPath = path.join(artifactsDir, "storyboard.json");
    const planRes = runStoryboardCli([
      "--release", releaseJsonPath,
      "--evidence", evidenceJsonPath,
      "--out", storyboardJsonPath,
    ]);
    assert.equal(planRes.status, 0, `plan.mjs failed: ${planRes.stderr}`);
    assert.ok(existsSync(storyboardJsonPath));

    const initialStoryboard = JSON.parse(readFileSync(storyboardJsonPath, "utf8"));
    assert.equal(initialStoryboard.review_summary.status, "pending_review");
    assert.equal(initialStoryboard.review_summary.render_ready, false);

    // 6. Stage 4: Verify that unapproved storyboard cannot be rendered
    const unapprovedRenderRes = runRenderAdapterCli([
      "--storyboard", storyboardJsonPath,
      "--evidence-manifest", evidenceJsonPath,
      "--output-dir", renderDir,
      "--skip-render",
    ]);
    assert.equal(unapprovedRenderRes.status, 3, "Adapter must fail on unapproved storyboard");
    assert.match(unapprovedRenderRes.stderr, /NOT_APPROVED/);

    // 7. Stage 5: Approve storyboard explicitly
    const approvedStoryboardJsonPath = path.join(artifactsDir, "storyboard-approved.json");
    const approveRes = runStoryboardCli([
      "--release", releaseJsonPath,
      "--evidence", evidenceJsonPath,
      "--approve",
      "--out", approvedStoryboardJsonPath,
    ]);
    assert.equal(approveRes.status, 0, `plan.mjs --approve failed: ${approveRes.stderr}`);

    // 8. Stage 6: Execute adapter with approved storyboard
    const renderRes = runRenderAdapterCli([
      "--storyboard", approvedStoryboardJsonPath,
      "--evidence-manifest", evidenceJsonPath,
      "--evidence-dir", evidenceDir,
      "--output-dir", renderDir,
      "--skip-render",
      "--force-overwrite",
    ]);
    assert.equal(renderRes.status, 0, `adapter failed: ${renderRes.stderr}`);

    assert.ok(existsSync(path.join(renderDir, "composition", "index.html")));
    assert.ok(existsSync(path.join(renderDir, "composition-brief.md")));
    assert.ok(existsSync(path.join(renderDir, "shipshow-plan.md")));
    assert.ok(existsSync(path.join(renderDir, "brag-plan.md")));
    assert.ok(existsSync(path.join(renderDir, "composition", "assets", "evidence", "ev-1.png")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("E2E Orchestration: Pipeline halts safely when evidence is missing", () => {
  const dir = makeTempDir("shipshow e2e failure-");
  try {
    const repoFixture = createRepo("shipshow-fail-repo-");
    const evidenceDir = path.join(dir, "evidence");
    const artifactsDir = path.join(dir, "artifacts");
    const renderDir = path.join(dir, "render");

    mkdirSync(evidenceDir, { recursive: true });
    mkdirSync(artifactsDir, { recursive: true });

    repoFixture.write("README.md", "# Initial\n");
    repoFixture.commit("Initial");
    repoFixture.git("tag", "v1.0.0");

    repoFixture.write("feature.js", "export const hello = true;\n");
    repoFixture.commit("feat(export): add CSV export");
    repoFixture.git("tag", "v1.1.0");


    // Leave evidence directory empty
    const releaseJsonPath = path.join(artifactsDir, "release-analysis.json");
    runCli(["--repo", repoFixture.dir, "--from", "v1.0.0", "--to", "v1.1.0", "--out", releaseJsonPath]);


    const evidenceJsonPath = path.join(artifactsDir, "evidence-manifest.json");
    runEvidenceCli(["--dir", evidenceDir, "--out", evidenceJsonPath]);

    // Plan storyboard with missing evidence
    const storyboardPath = path.join(artifactsDir, "storyboard.json");
    runStoryboardCli(["--release", releaseJsonPath, "--evidence", evidenceJsonPath, "--out", storyboardPath]);

    // Approval must fail because evidence is missing
    const approveRes = runStoryboardCli([
      "--release", releaseJsonPath,
      "--evidence", evidenceJsonPath,
      "--approve",
      "--out", path.join(artifactsDir, "approved.json"),
    ]);
    assert.equal(approveRes.status, 3, "Approval must fail when blockers exist");
    assert.match(approveRes.stderr, /APPROVAL_BLOCKED/);

    // Renderer must refuse unapproved storyboard
    const renderRes = runRenderAdapterCli([
      "--storyboard", storyboardPath,
      "--evidence-manifest", evidenceJsonPath,
      "--output-dir", renderDir,
      "--skip-render",
    ]);
    assert.equal(renderRes.status, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
