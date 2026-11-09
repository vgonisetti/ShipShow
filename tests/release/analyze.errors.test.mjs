import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { SCHEMA, runCli } from "../helpers/cli.mjs";
import { buildReleaseRepo, createRepo, makeTempDir, removeDir } from "../helpers/git-fixture.mjs";
import { validate } from "../helpers/validate-schema.mjs";

describe("invalid arguments (exit 2)", () => {
  let repo;
  before(() => { repo = buildReleaseRepo(); });
  after(() => repo.cleanup());

  const cases = {
    "no arguments": [],
    "missing --from": ["--to", "v1.1.0"],
    "--from without value": ["--from"],
    "--from followed by an option": ["--from", "--to", "x"],
    "empty --from": ["--from="],
    "unknown option": ["--from", "v1.0.0", "--bogus"],
    "positional argument": ["--from", "v1.0.0", "extra"],
    "duplicate option": ["--from", "v1.0.0", "--from", "v1.1.0"],
    "ref starting with '-'": ["--from=-x"],
    "option-injection ref": ["--from=--output=/tmp/x"],
    "ref with whitespace": ["--from", "a b"],
    "non-numeric --max-commits": ["--from", "v1.0.0", "--max-commits", "abc"],
    "zero --max-commits": ["--from", "v1.0.0", "--max-commits", "0"],
    "negative --max-files": ["--from", "v1.0.0", "--max-files", "-1"],
    "huge --max-files": ["--from", "v1.0.0", "--max-files", "99999999999"],
    "flag with value": ["--from", "v1.0.0", "--allow-out-in-repo=yes"],
  };
  for (const [name, args] of Object.entries(cases)) {
    it(name, () => {
      const r = runCli(args.includes("--repo") ? args : ["--repo", repo.dir, ...args]);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /^error\[INVALID_ARGUMENT\]:/);
      assert.equal(r.stdout, "");
    });
  }

  it("nonexistent --repo directory and --repo pointing at a file", () => {
    const missing = runCli(["--repo", path.join(repo.dir, "does-not-exist"), "--from", "v1.0.0"]);
    assert.equal(missing.status, 2);
    const file = runCli(["--repo", path.join(repo.dir, "README.md"), "--from", "v1.0.0"]);
    assert.equal(file.status, 2);
  });

  it("--help prints usage and exits 0", () => {
    const r = runCli(["--help"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Usage: node scripts\/release\/analyze\.mjs/);
  });
});

describe("missing refs and repositories (exit 3)", () => {
  let repo;
  before(() => { repo = buildReleaseRepo(); });
  after(() => repo.cleanup());

  it("unknown --from / --to", () => {
    const a = runCli(["--repo", repo.dir, "--from", "no-such-ref"]);
    assert.equal(a.status, 3);
    assert.match(a.stderr, /^error\[REF_NOT_FOUND\]: Cannot resolve --from "no-such-ref"/);
    const b = runCli(["--repo", repo.dir, "--from", "v1.0.0", "--to", "no-such-ref"]);
    assert.equal(b.status, 3);
    assert.match(b.stderr, /REF_NOT_FOUND.*--to/);
    assert.equal(a.stdout, "");
  });

  it("refs that are not commits, ranges, and revision expressions that do not resolve", () => {
    for (const ref of ["HEAD:README.md", "v1.0.0..v1.1.0", "HEAD~999"]) {
      const r = runCli(["--repo", repo.dir, "--from", ref]);
      assert.equal(r.status, 3, ref);
      assert.match(r.stderr, /REF_NOT_FOUND/, ref);
    }
  });

  it("a directory that is not a git repository", () => {
    const empty = makeTempDir("rel-an-empty-");
    try {
      const r = runCli(["--repo", empty, "--from", "main"]);
      assert.equal(r.status, 3);
      assert.match(r.stderr, /^error\[NOT_A_GIT_REPO\]/);
    } finally {
      removeDir(empty);
    }
  });

  it("unrelated histories in a full clone", () => {
    const r = createRepo();
    try {
      r.write("a.txt", "a\n");
      r.commit("one");
      r.git("checkout", "-q", "--orphan", "other");
      r.git("rm", "-rfq", ".");
      r.write("b.txt", "b\n");
      r.commit("unrelated");
      const out = runCli(["--repo", r.dir, "--from", "main", "--to", "other"]);
      assert.equal(out.status, 3);
      assert.match(out.stderr, /^error\[NO_MERGE_BASE\]/);
    } finally {
      r.cleanup();
    }
  });
});

describe("--out handling", () => {
  let repo;
  let outDir;
  before(() => { repo = buildReleaseRepo(); outDir = makeTempDir("rel-an-out-"); });
  after(() => { repo.cleanup(); removeDir(outDir); });

  it("writes a schema-valid file outside the repository and prints nothing", () => {
    const target = path.join(outDir, "analysis.json");
    const r = runCli(["--repo", repo.dir, "--from", "v1.0.0", "--to", "v1.1.0", "--out", target]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
    assert.deepEqual(validate(SCHEMA, JSON.parse(readFileSync(target, "utf8"))), []);
  });

  it("refuses to write inside .git or inside the analyzed working tree", () => {
    for (const target of [path.join(repo.dir, ".git", "analysis.json"), path.join(repo.dir, "analysis.json")]) {
      const r = runCli(["--repo", repo.dir, "--from", "v1.0.0", "--out", target]);
      assert.equal(r.status, 2, target);
      assert.match(r.stderr, /INVALID_ARGUMENT/);
      assert.equal(existsSync(target), false);
    }
  });

  it("refuses a missing parent directory or a directory target", () => {
    assert.equal(runCli(["--repo", repo.dir, "--from", "v1.0.0", "--out", path.join(outDir, "nope", "x.json")]).status, 2);
    assert.equal(runCli(["--repo", repo.dir, "--from", "v1.0.0", "--out", outDir]).status, 2);
  });

  it("does not overwrite anything when analysis fails", () => {
    const target = path.join(outDir, "keep.json");
    writeFileSync(target, "keep");
    const r = runCli(["--repo", repo.dir, "--from", "no-such-ref", "--out", target]);
    assert.equal(r.status, 3);
    assert.equal(readFileSync(target, "utf8"), "keep");
  });
});
