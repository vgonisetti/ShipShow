// Test helper: builds throwaway git repositories in the OS temp directory.
// Fixed identity and dates keep every fixture (and therefore every golden assertion) deterministic.
// Nothing here touches the workspace repository.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.toUpperCase().startsWith("GIT_")) env[k] = v;
  return { ...env, ...extra };
}

export const FIXTURE_AUTHOR = { name: "Fixture Author", email: "fixture.author@example.org" };

export function makeTempDir(prefix = "rel-an-") {
  return realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

export function createRepo(prefix = "rel-an-") {
  const dir = makeTempDir(prefix);
  let tick = 0;

  function git(...args) {
    tick++;
    const stamp = `${1704067200 + tick * 60} +0000`;
    const env = cleanEnv({
      GIT_AUTHOR_NAME: FIXTURE_AUTHOR.name,
      GIT_AUTHOR_EMAIL: FIXTURE_AUTHOR.email,
      GIT_COMMITTER_NAME: FIXTURE_AUTHOR.name,
      GIT_COMMITTER_EMAIL: FIXTURE_AUTHOR.email,
      GIT_AUTHOR_DATE: stamp,
      GIT_COMMITTER_DATE: stamp,
      GIT_CONFIG_NOSYSTEM: "1",
    });
    const result = spawnSync(
      "git",
      ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.autocrlf=false", "-c", "init.defaultBranch=main", ...args],
      { cwd: dir, encoding: "utf8", env, windowsHide: true },
    );
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  }

  git("init", "-q", "-b", "main");

  const repo = {
    dir,
    git,
    write(rel, content) {
      const target = path.join(dir, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
    remove(rel) {
      rmSync(path.join(dir, rel), { force: true });
    },
    move(from, to) {
      mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
      renameSync(path.join(dir, from), path.join(dir, to));
    },
    commit(subject, body) {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", subject, ...(body ? ["-m", body] : []));
      return git("rev-parse", "HEAD");
    },
    cleanup() {
      removeDir(dir);
    },
  };
  return repo;
}

/** v1.0.0 -> v1.1.0 with a feature, a docs-only change, a lockfile bump and a fix. */
export function buildReleaseRepo() {
  const r = createRepo();
  r.write("README.md", "# App\n");
  r.write("package.json", '{"name":"app"}\n');
  r.write("package-lock.json", "{}\n");
  r.write("src/app.js", "export const a = 1;\n");
  r.write("docs/guide.md", "# Guide\n");
  r.write("tests/app.test.js", "// test\n");
  r.commit("Initial commit");
  r.git("tag", "v1.0.0");

  r.write("src/export/csv.js", 'export function toCsv(rows) {\n  return rows.join(",");\n}\n');
  r.write("src/app.js", 'export const a = 1;\nexport { toCsv } from "./export/csv.js";\n');
  r.commit("feat: add CSV export", "Lets users export tables.");

  r.write("docs/guide.md", "# Guide\nExport section.\n");
  r.commit("docs: describe export");

  r.write("package-lock.json", '{"lockfileVersion":3}\n');
  r.commit("chore: bump deps");

  r.write("src/export/csv.js", 'export function toCsv(rows) {\n  if (!rows.length) return "";\n  return rows.join(",");\n}\n');
  r.commit("fix: handle empty rows");
  r.git("tag", "v1.1.0");
  return r;
}
