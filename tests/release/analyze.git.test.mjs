import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { analyze } from "../../scripts/release/analyze.mjs";
import { analyzeOk } from "../helpers/cli.mjs";
import { buildReleaseRepo, createRepo } from "../helpers/git-fixture.mjs";

describe("valid comparison (tags)", () => {
  let repo;
  before(() => { repo = buildReleaseRepo(); });
  after(() => repo.cleanup());

  it("reports commits, classifications, totals and a single high-confidence feature", () => {
    const a = analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0");
    assert.equal(a.range.from.input, "v1.0.0");
    assert.equal(a.range.complete, true);
    assert.equal(a.range.from_is_ancestor_of_to, true);
    assert.equal(a.range.commit_count, 4);
    assert.deepEqual(a.commits.map((c) => c.classification), ["feature", "docs", "chore", "fix"]);
    assert.deepEqual(a.commits.map((c) => c.subject), ["feat: add CSV export", "docs: describe export", "chore: bump deps", "fix: handle empty rows"]);

    assert.equal(a.totals.files_changed, 4);
    assert.equal(a.totals.insertions, 7);
    assert.equal(a.totals.deletions, 1);
    assert.equal(a.totals.by_status.added, 1);
    assert.equal(a.totals.by_status.modified, 3);
    assert.equal(a.totals.by_category.source, 2);
    assert.equal(a.totals.by_category.docs, 1);
    assert.equal(a.totals.by_category.lockfile, 1);
    assert.ok(a.areas.some((x) => x.area === "src/export" && x.files === 1));

    assert.equal(a.candidate_features.length, 1);
    const [feature] = a.candidate_features;
    assert.equal(feature.confidence, "high");
    assert.equal(feature.title, "add CSV export");
    assert.deepEqual(feature.paths, ["src/app.js", "src/export/csv.js"]);
    assert.deepEqual(feature.commit_shas, [a.commits[0].sha]);
    assert.ok(feature.reasons.includes("conventional_commit_feat"));
    assert.equal(a.commits[0].body, "Lets users export tables.");
  });

  it("is deterministic and defaults --to to HEAD", () => {
    const first = analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0");
    const second = analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0");
    const viaHead = analyzeOk(repo.dir, "--from", "v1.0.0");
    assert.deepEqual(first, second);
    assert.equal(viaHead.range.to.sha, first.range.to.sha);
    assert.equal(JSON.stringify({ ...viaHead, range: null }), JSON.stringify({ ...first, range: null }));
  });

  it("accepts SHAs, relative revisions and annotated tags", () => {
    repo.git("tag", "-a", "-m", "annotated", "v1.1.0-ann");
    const sha = repo.git("rev-parse", "v1.0.0");
    const a = analyzeOk(repo.dir, "--from", sha, "--to", "v1.1.0-ann");
    const b = analyzeOk(repo.dir, "--from", "HEAD~4", "--to", "HEAD");
    assert.equal(a.range.to.sha, repo.git("rev-parse", "HEAD"));
    assert.equal(a.range.commit_count, 4);
    assert.equal(b.range.from.sha, sha);
  });

  it("warns on empty and swapped ranges instead of failing", () => {
    const same = analyzeOk(repo.dir, "--from", "v1.1.0", "--to", "v1.1.0");
    assert.equal(same.range.commit_count, 0);
    assert.ok(same.warnings.some((w) => w.code === "empty_range"));
    const swapped = analyzeOk(repo.dir, "--from", "v1.1.0", "--to", "v1.0.0");
    assert.ok(swapped.warnings.some((w) => w.code === "refs_possibly_swapped"));
    assert.equal(swapped.files.length, 0);
  });

  it("truncates commits and files with explicit warnings while keeping totals", () => {
    const a = analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0", "--max-commits", "1", "--max-files", "1");
    assert.equal(a.range.commit_count, 4);
    assert.equal(a.range.commits_included, 1);
    assert.equal(a.commits[0].subject, "fix: handle empty rows");
    assert.equal(a.files.length, 1);
    assert.equal(a.totals.files_changed, 4);
    assert.ok(a.warnings.some((w) => w.code === "commits_truncated"));
    assert.ok(a.warnings.some((w) => w.code === "files_truncated"));
  });
});

describe("renamed, deleted and unusual paths", () => {
  let repo;
  before(() => {
    repo = createRepo();
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n";
    repo.write("src/old-name.js", body);
    repo.write("src/pure-old.js", body.replace(/line/g, "row"));
    repo.write("src/remove me.js", "x\ny\n");
    repo.commit("base");
    repo.git("tag", "base");
    repo.write("src/old-name.js", body.replace("line 7", "line seven"));
    repo.git("add", "-A");
    repo.git("mv", "src/old-name.js", "src/new-name.js");
    repo.move("src/pure-old.js", "src/deep/pure-new.js");
    repo.remove("src/remove me.js");
    repo.write("src/héllo wörld.js", "unique content here\n");
    repo.commit("feat: reorganise");
  });
  after(() => repo.cleanup());

  it("represents renames (with and without edits), deletions and unicode/space paths", () => {
    const a = analyzeOk(repo.dir, "--from", "base");
    const byPath = Object.fromEntries(a.files.map((f) => [f.path, f]));

    const edited = byPath["src/new-name.js"];
    assert.equal(edited.status, "renamed");
    assert.equal(edited.old_path, "src/old-name.js");
    assert.ok(edited.similarity >= 50 && edited.similarity < 100, `similarity ${edited.similarity}`);
    assert.equal(edited.insertions, 1);
    assert.equal(edited.deletions, 1);

    const pure = byPath["src/deep/pure-new.js"];
    assert.equal(pure.status, "renamed");
    assert.equal(pure.old_path, "src/pure-old.js");
    assert.equal(pure.similarity, 100);
    assert.equal(pure.insertions, 0);
    assert.equal(pure.deletions, 0);

    const removed = byPath["src/remove me.js"];
    assert.equal(removed.status, "deleted");
    assert.equal(removed.insertions, 0);
    assert.equal(removed.deletions, 2);
    assert.equal(removed.new_mode, "000000");

    assert.equal(byPath["src/héllo wörld.js"].status, "added");
    assert.equal(a.totals.by_status.renamed, 2);
    assert.equal(a.totals.by_status.deleted, 1);
    assert.equal(a.totals.files_changed, 4);
  });

  it("lists per-commit renames with old paths", () => {
    const a = analyzeOk(repo.dir, "--from", "base");
    const rename = a.commits[0].files.find((f) => f.path === "src/new-name.js");
    assert.equal(rename.status, "renamed");
    assert.equal(rename.old_path, "src/old-name.js");
  });
});

describe("binary files", () => {
  let repo;
  before(() => {
    repo = createRepo();
    repo.write("assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3, 0, 255]));
    repo.write("notes.txt", "a\nb\n");
    repo.commit("base");
    repo.git("tag", "base");
    repo.write("assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 9, 9, 9, 0, 0, 7]));
    repo.write("assets/new.bin", Buffer.from([0, 1, 2, 3, 0, 0]));
    repo.write("notes.txt", "a\nb\nc\nd\n");
    repo.commit("update assets");
  });
  after(() => repo.cleanup());

  it("marks binaries, leaves their line counts null and counts them in totals", () => {
    const a = analyzeOk(repo.dir, "--from", "base");
    const byPath = Object.fromEntries(a.files.map((f) => [f.path, f]));
    for (const p of ["assets/logo.png", "assets/new.bin"]) {
      assert.equal(byPath[p].binary, true, p);
      assert.equal(byPath[p].insertions, null, p);
      assert.equal(byPath[p].deletions, null, p);
    }
    assert.equal(byPath["assets/logo.png"].status, "modified");
    assert.equal(byPath["assets/logo.png"].category, "asset");
    assert.equal(byPath["notes.txt"].binary, false);
    assert.equal(byPath["notes.txt"].insertions, 2);
    assert.equal(a.totals.binary_files, 2);
    assert.equal(a.totals.insertions, 2);
  });
});

describe("merge commits and diverged refs", () => {
  let repo;
  let docsSha;
  before(() => {
    repo = createRepo();
    repo.write("README.md", "# App\n");
    repo.commit("base");
    repo.git("tag", "base");
    repo.git("checkout", "-q", "-b", "feature/x");
    repo.write("src/widget.js", "export const widget = 1;\n");
    repo.commit("feat: add widget");
    repo.git("checkout", "-q", "main");
    repo.write("README.md", "# App\nmore\n");
    docsSha = repo.commit("docs: tweak readme");
    repo.git("merge", "--no-ff", "-q", "feature/x", "-m", "Merge pull request #7 from org/feature-x");
  });
  after(() => repo.cleanup());

  it("flags merges, has no per-commit files for them, extracts PR refs and avoids duplicate candidates", () => {
    const a = analyzeOk(repo.dir, "--from", "base");
    assert.equal(a.range.commit_count, 3);
    const merge = a.commits.find((c) => c.is_merge);
    assert.equal(merge.parents.length, 2);
    assert.equal(merge.files_available, false);
    assert.deepEqual(merge.files, []);
    assert.equal(merge.classification, "merge");
    assert.deepEqual(merge.pr_refs, [7]);
    assert.equal(a.commits[a.commits.length - 1].sha, merge.sha);
    assert.equal(a.commits.filter((c) => !c.is_merge).every((c) => c.files_available), true);

    const paths = a.files.map((f) => f.path);
    assert.deepEqual(paths, ["README.md", "src/widget.js"]);
    assert.equal(a.candidate_features.length, 1);
    assert.equal(a.candidate_features[0].title, "add widget");
  });

  it("handles a diverged --from (not an ancestor of --to)", () => {
    const a = analyzeOk(repo.dir, "--from", docsSha, "--to", "feature/x");
    assert.equal(a.range.from_is_ancestor_of_to, false);
    assert.equal(a.range.base_sha, repo.git("rev-parse", "base"));
    assert.equal(a.range.commit_count, 1);
    assert.deepEqual(a.files.map((f) => f.path), ["src/widget.js"]);
  });

  it("handles --source github with offline fallback conforming to schema", () => {
    const a = analyzeOk(repo.dir, "--from", "base", "--source", "github");
    assert.equal(a.range.commit_count, 3);
    assert.ok(Array.isArray(a.candidate_features));
    // When offline / gh fails, warning is captured cleanly
    if (a.warnings.some((w) => w.code === "github_context_unavailable")) {
      const warn = a.warnings.find((w) => w.code === "github_context_unavailable");
      assert.equal(warn.severity, "warning");
    }
  });

  it("enriches candidate features via PR titles when mockPrs provided", () => {
    const mockPrs = [
      {
        number: 7,
        title: "feat(widget): interactive widget component (#7)",
        body: "Detailed PR description",
      },
    ];
    const a = analyze({
      repo: repo.dir,
      from: "base",
      source: "github",
      mockPrs,
    });
    assert.equal(a.range.commit_count, 3);
    const widgetCand = a.candidate_features.find((cf) => cf.pr_refs.includes(7));
    assert.ok(widgetCand, "found candidate feature linked to PR #7");
    assert.ok(widgetCand.title.includes("widget"));
  });
});
