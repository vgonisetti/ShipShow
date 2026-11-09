import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { analyzeOk, runCli } from "../helpers/cli.mjs";
import { FIXTURE_AUTHOR, buildReleaseRepo, createRepo, makeTempDir, removeDir } from "../helpers/git-fixture.mjs";

function listTree(dir, base = dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const s = statSync(full);
    out.push(`${path.relative(base, full)}:${s.isDirectory() ? "d" : s.size}`);
    if (s.isDirectory()) listTree(full, base, out);
  }
  return out;
}
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function snapshot(repo) {
  const gitDir = path.join(repo.dir, ".git");
  return {
    head: repo.git("rev-parse", "HEAD"),
    refs: repo.git("for-each-ref"),
    status: repo.git("--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"),
    index: sha256(path.join(gitDir, "index")),
    gitLayout: listTree(gitDir),
    worktree: ["README.md", "docs/guide.md", "scratch.txt"].map((f) => sha256(path.join(repo.dir, f))),
  };
}

describe("analysis never modifies the analyzed repository", () => {
  let repo;
  before(() => {
    repo = buildReleaseRepo();
    repo.write("README.md", "# App\nunstaged edit\n");
    repo.write("docs/guide.md", "# Guide\nstaged edit\n");
    repo.git("add", "docs/guide.md");
    repo.write("scratch.txt", "untracked\n");
    repo.git("--no-optional-locks", "status", "--porcelain=v1"); // prime
  });
  after(() => repo.cleanup());

  it("leaves HEAD, refs, index, .git layout and the dirty working tree untouched", () => {
    const before = snapshot(repo);
    analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0");
    analyzeOk(repo.dir, "--from", "HEAD~2");
    runCli(["--repo", repo.dir, "--from", "nope"]);
    assert.deepEqual(snapshot(repo), before);
    assert.match(before.status, /M README.md/);
    assert.match(before.status, /\?\? scratch.txt/);
  });
});

describe("hostile repository configuration", () => {
  let repo;
  let evil;
  before(() => {
    repo = buildReleaseRepo();
    evil = makeTempDir("rel-an-evil-");
  });
  after(() => { repo.cleanup(); removeDir(evil); });

  it("does not execute configured external diff or fsmonitor commands", () => {
    const marker = path.join(evil, "marker.txt");
    const writer = path.join(evil, "writer.mjs");
    writeFileSync(writer, `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
    const command = `node ${writer.replaceAll("\\", "/")}`;
    repo.git("config", "diff.external", command);
    repo.git("config", "core.fsmonitor", command);

    // Control: a plain `git diff` in this repository DOES run the configured command,
    // proving the test setup is hostile enough to be meaningful.
    repo.git("diff", "v1.0.0", "v1.1.0");
    assert.equal(existsSync(marker), true, "control failed: hostile config did not trigger");
    rmSync(marker);

    analyzeOk(repo.dir, "--from", "v1.0.0", "--to", "v1.1.0");
    assert.equal(existsSync(marker), false, "analyzer executed a command from repository config");
  });
});

describe("sensitive data handling", () => {
  let repo;
  const ghToken = `ghp_${"Zy9x".repeat(10)}`;
  const awsKey = `AKIA${"QWERTYUI".repeat(2)}`;
  before(() => {
    repo = createRepo();
    repo.write("README.md", "# App\n");
    repo.commit("base");
    repo.git("tag", "base");
    repo.write(".env", "SECRET=1\n");
    repo.write("keys/server.pem", "pem\n");
    repo.write("config/credentials/prod.json", "{}\n");
    repo.write(".env.example", "SECRET=\n");
    repo.write("src/ok.js", "export const ok = 1;\n");
    repo.commit(`feat: add ok (token ${ghToken})`, [
      `Contact dev@example.com, key ${awsKey}.`, "password=hunter2hunter2", "", `Signed-off-by: ${FIXTURE_AUTHOR.name} <${FIXTURE_AUTHOR.email}>`,
    ].join("\n"));
  });
  after(() => repo.cleanup());

  it("omits secret-like paths and redacts token-like strings, emails and trailers", () => {
    const result = runCli(["--repo", repo.dir, "--from", "base"]);
    assert.equal(result.status, 0, result.stderr);
    const a = result.json();
    assert.deepEqual(a.files.map((f) => f.path), [".env.example", "src/ok.js"]);
    assert.deepEqual(a.commits[0].files.map((f) => f.path), [".env.example", "src/ok.js"]);
    assert.equal(a.excluded.sensitive_paths, 3);
    for (const leak of [".env\"", "server.pem", "credentials/prod.json", ghToken, awsKey, "dev@example.com", "hunter2hunter2", FIXTURE_AUTHOR.email, "Signed-off-by"]) {
      assert.ok(!result.stdout.includes(leak), `output leaked ${leak}`);
    }
    assert.match(a.commits[0].subject, /\[REDACTED_TOKEN\]/);
    const codes = a.warnings.map((w) => w.code);
    assert.ok(codes.includes("sensitive_paths_excluded") && codes.includes("redactions_applied"));
  });
});

describe("privacy of the output", () => {
  let repo;
  before(() => { repo = buildReleaseRepo(); });
  after(() => repo.cleanup());

  it("contains no author identity, absolute repository path or generation timestamp", () => {
    const result = runCli(["--repo", repo.dir, "--from", "v1.0.0", "--to", "v1.1.0"]);
    assert.equal(result.status, 0);
    for (const leak of [FIXTURE_AUTHOR.name, FIXTURE_AUTHOR.email, repo.dir, repo.dir.replaceAll("\\", "/"), repo.dir.replaceAll("\\", "\\\\")]) {
      assert.ok(!result.stdout.includes(leak), `output leaked ${leak}`);
    }
    const keys = Object.keys(JSON.parse(result.stdout));
    assert.ok(!keys.some((k) => /generated|timestamp|author/i.test(k)));
  });
});
