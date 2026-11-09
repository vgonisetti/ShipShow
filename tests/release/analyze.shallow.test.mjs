import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { analyzeOk, runCli } from "../helpers/cli.mjs";
import { buildReleaseRepo, cleanEnv, createRepo, makeTempDir, removeDir } from "../helpers/git-fixture.mjs";

// Shallow clones are made from a LOCAL fixture repository via a file:// URL. The analyzer itself
// never fetches anything; the clone is only test setup.
function shallowClone(sourceDir, destDir, ...flags) {
  const r = spawnSync("git", ["clone", "-q", ...flags, pathToFileURL(sourceDir).href, destDir], { encoding: "utf8", env: cleanEnv() });
  if (r.status !== 0) throw new Error(`clone failed: ${r.stderr}`);
}

describe("shallow repositories", () => {
  let source;
  let dest;
  before(() => {
    source = buildReleaseRepo(); // 5 commits; v1.0.0 -> first commit
    dest = makeTempDir("rel-an-shallow-");
  });
  after(() => { source.cleanup(); removeDir(dest); });

  it("analyzes within the available history and warns", () => {
    const clone = path.join(dest, "depth2");
    shallowClone(source.dir, clone, "--depth", "2");
    const a = analyzeOk(clone, "--from", "HEAD~1", "--to", "HEAD");
    assert.equal(a.repository.shallow, true);
    assert.ok(a.warnings.some((w) => w.code === "shallow_repository"));
    assert.equal(a.range.complete, true);
    assert.equal(a.range.commit_count, 1);
    assert.equal(a.commits[0].subject, "fix: handle empty rows");
  });

  it("explains missing history when a ref is beyond the shallow boundary", () => {
    const clone = path.join(dest, "depth2-missing");
    shallowClone(source.dir, clone, "--depth", "2");
    const r = runCli(["--repo", clone, "--from", "v1.0.0"]);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /REF_NOT_FOUND/);
    assert.match(r.stderr, /shallow/i);
  });

  it("reports an empty range plus the shallow warning", () => {
    const clone = path.join(dest, "depth1");
    shallowClone(source.dir, clone, "--depth", "1");
    const a = analyzeOk(clone, "--from", "HEAD", "--to", "HEAD");
    const codes = a.warnings.map((w) => w.code);
    assert.ok(codes.includes("shallow_repository") && codes.includes("empty_range"));
  });
});

describe("shallow repository with an unknowable merge base", () => {
  let source;
  let dest;
  before(() => {
    source = createRepo();
    source.write("README.md", "# App\n");
    source.commit("base");
    source.git("checkout", "-q", "-b", "feature/x");
    source.write("src/widget.js", "export const w = 1;\n");
    source.commit("feat: add widget");
    source.git("checkout", "-q", "main");
    source.write("README.md", "# App\nmore\n");
    source.commit("docs: tweak");
    source.git("merge", "--no-ff", "-q", "feature/x", "-m", "Merge feature");
    dest = makeTempDir("rel-an-shallow-");
  });
  after(() => { source.cleanup(); removeDir(dest); });

  it("falls back to a direct diff, marks the result incomplete and warns", () => {
    const clone = path.join(dest, "depth1-all");
    shallowClone(source.dir, clone, "--depth", "1", "--no-single-branch");
    const a = analyzeOk(clone, "--from", "origin/main", "--to", "origin/feature/x");
    assert.equal(a.range.base_sha, null);
    assert.equal(a.range.from_is_ancestor_of_to, null);
    assert.equal(a.range.complete, false);
    const codes = a.warnings.map((w) => w.code);
    assert.ok(codes.includes("base_unavailable") && codes.includes("shallow_repository"));
    assert.ok(a.files.length > 0);
  });
});
