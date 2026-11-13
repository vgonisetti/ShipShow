import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  ALLOWED_GIT_SUBCOMMANDS, AnalyzerError, MODULE_PATH, areaOf, categorize, classifyCommit,
  extractPrRefs, isSensitivePath, normalizeOptions, parseArgs, parseNameStatus, parseNumstat, parseRawDiff,
  redactText, runGit, validateRefSyntax,
} from "../../scripts/release/analyze.mjs";
import { SCHEMA } from "../helpers/cli.mjs";
import { findUnsupportedKeywords, validate } from "../helpers/validate-schema.mjs";

describe("redactText", () => {
  // Secret-looking values are assembled at runtime so no real-looking literal sits in the repo.
  const ghToken = `ghp_${"a1B2".repeat(10)}`;
  const awsKey = `AKIA${"ABCDEFGH".repeat(2)}`;

  it("redacts tokens, keys, emails, URL credentials and key=value secrets", () => {
    const input = [
      `token ${ghToken}`, `aws ${awsKey}`, "mail dev@example.com", "url https://user:hunter2pass@example.com/x",
      "password=correcthorse", "Authorization: abcdef123456",
    ].join("\n");
    const { text, count } = redactText(input);
    for (const secret of [ghToken, awsKey, "dev@example.com", "hunter2pass", "correcthorse", "abcdef123456"]) {
      assert.ok(!text.includes(secret), `leaked ${secret}`);
    }
    assert.ok(count >= 6);
  });
  it("removes PII trailers and bidi/control characters", () => {
    const { text } = redactText("fix thing\n\nSigned-off-by: A B <a@b.co>\nCo-authored-by: C D <c@d.io>\u202e evil\u0007");
    assert.ok(!/signed-off-by|co-authored-by|a@b\.co|\u202e|\u0007/i.test(text));
  });
  it("leaves ordinary prose alone", () => {
    const { text, count } = redactText("Improve token handling and password reset flow");
    assert.equal(text, "Improve token handling and password reset flow");
    assert.equal(count, 0);
  });
});

describe("isSensitivePath", () => {
  it("flags secret-like paths", () => {
    for (const p of [".env", "a/.env.local", "keys/s.pem", "id_rsa", "config/credentials/x.json", "secrets.yaml", ".npmrc", "infra/terraform.tfstate", "svc/service-account-prod.json", "x/.aws/config"]) {
      assert.equal(isSensitivePath(p), true, p);
    }
  });
  it("does not flag look-alikes", () => {
    for (const p of [".env.example", ".env.sample", "src/environment.js", "id_rsa.pub", "docs/secrets-guide.md", "src/keyboard.js"]) {
      assert.equal(isSensitivePath(p), false, p);
    }
  });
});

describe("categorize and areaOf", () => {
  const cases = {
    "package-lock.json": "lockfile", "dist/app.js": "generated", "src/app.min.js": "generated",
    ".github/workflows/ci.yml": "ci", "tests/a.js": "test", "src/a.test.ts": "test", "src/foo_test.go": "test",
    "tests/fixtures/data.json": "test", "docs/x.md": "docs", "docs/diagram.png": "docs", "README.md": "docs",
    LICENSE: "docs", "logo.png": "asset", "src/a.ts": "source", "package.json": "config", ".eslintrc": "config", Makefile: "other",
  };
  for (const [p, expected] of Object.entries(cases)) it(`${p} -> ${expected}`, () => assert.equal(categorize(p), expected));
  it("derives areas", () => {
    assert.equal(areaOf("README.md"), "(root)");
    assert.equal(areaOf("src/app.js"), "src");
    assert.equal(areaOf("src/export/csv.js"), "src/export");
    assert.equal(areaOf("docs/guide.md"), "docs");
  });
});

describe("classifyCommit / extractPrRefs", () => {
  const src = [{ category: "source" }];
  it("classifies by conventional prefix, files, keyword, merge", () => {
    assert.deepEqual(classifyCommit({ subject: "feat(ui): add thing", isMerge: false, files: src }), { classification: "feature", conventional_type: "feat", title: "add thing", basis: "conventional" });
    assert.equal(classifyCommit({ subject: "feat!: break", isMerge: false, files: src }).classification, "feature");
    assert.equal(classifyCommit({ subject: "Add export button", isMerge: false, files: src }).basis, "keyword");
    assert.equal(classifyCommit({ subject: "Added docs", isMerge: false, files: [{ category: "docs" }] }).classification, "docs");
    assert.equal(classifyCommit({ subject: "Bump", isMerge: false, files: [{ category: "lockfile" }] }).classification, "chore");
    assert.equal(classifyCommit({ subject: "Fix crash", isMerge: false, files: src }).classification, "fix");
    assert.equal(classifyCommit({ subject: "Merge pull request #3", isMerge: true, files: [] }).classification, "merge");
    assert.equal(classifyCommit({ subject: "Random", isMerge: false, files: src }).classification, "other");
  });
  it("extracts PR references locally from messages", () => {
    assert.deepEqual(extractPrRefs("Merge pull request #12 from a/b", ""), [12]);
    assert.deepEqual(extractPrRefs("feat: thing (#34)", "Merge pull request #34 from x/y"), [34]);
    assert.deepEqual(extractPrRefs("nothing", ""), []);
  });
});

describe("git output parsers", () => {
  it("parses raw diff with spaces, renames and unicode", () => {
    const out = ":100644 100644 aaaa bbbb M\0src/a b.js\0:100644 100644 aaaa bbbb R087\0old.js\0new name.js\0:000000 100644 0000 cccc A\0añ.txt\0";
    const entries = parseRawDiff(out);
    assert.deepEqual(entries.map((e) => [e.status, e.path, e.oldPath, e.similarity]), [
      ["modified", "src/a b.js", null, null], ["renamed", "new name.js", "old.js", 87], ["added", "añ.txt", null, null],
    ]);
  });
  it("parses numstat including exact renames and binaries", () => {
    const stats = parseNumstat("1\t2\tsrc/a b.js\0" + "0\t0\t\0old.js\0new name.js\0" + "-\t-\timg.png\0");
    assert.deepEqual(stats.get("src/a b.js"), { ins: 1, del: 2, binary: false });
    assert.deepEqual(stats.get("new name.js"), { ins: 0, del: 0, binary: false });
    assert.equal(stats.get("img.png").binary, true);
  });
  it("parses name-status", () => {
    assert.deepEqual(parseNameStatus("A\0x.js\0R100\0o.js\0n.js\0D\0gone.js\0").map((e) => [e.status, e.path, e.oldPath]), [
      ["added", "x.js", null], ["renamed", "n.js", "o.js"], ["deleted", "gone.js", null],
    ]);
  });
  it("rejects malformed output instead of guessing", () => {
    assert.throws(() => parseRawDiff("garbage\0"), AnalyzerError);
    assert.throws(() => parseNumstat("garbage\0"), AnalyzerError);
  });
});

describe("argument validation", () => {
  it("parses --opt value and --opt=value", () => {
    assert.deepEqual(parseArgs(["--from=v1", "--to", "v2", "--allow-out-in-repo"]), { from: "v1", to: "v2", "allow-out-in-repo": true });
    assert.deepEqual(parseArgs(["--from=v1", "--source", "github"]), { from: "v1", source: "github" });
    assert.deepEqual(parseArgs(["--from=v1", "--source=git"]), { from: "v1", source: "git" });
  });
  it("rejects duplicates, unknown options, positionals and missing values", () => {
    for (const argv of [["--from", "a", "--from", "b"], ["--bogus"], ["x"], ["--from"], ["--from", "--to", "x"], ["--help=1"], ["--"]]) {
      assert.throws(() => parseArgs(argv), (e) => e instanceof AnalyzerError && e.exitCode === 2, JSON.stringify(argv));
    }
  });
  it("normalizes and validates --source", () => {
    assert.equal(normalizeOptions({ from: "v1", source: "github" }).source, "github");
    assert.equal(normalizeOptions({ from: "v1" }).source, "git");
    assert.throws(() => normalizeOptions({ from: "v1", source: "gitlab" }), (e) => e.code === "INVALID_ARGUMENT");
  });
  it("rejects dangerous or malformed refs", () => {
    for (const ref of ["", "-x", "--output=x", "a b", "a\nb", "a\u0000b", "x".repeat(300)]) {
      assert.throws(() => validateRefSyntax("from", ref), (e) => e.code === "INVALID_ARGUMENT", JSON.stringify(ref));
    }
    assert.equal(validateRefSyntax("from", "v1.0.0~2^{commit}"), "v1.0.0~2^{commit}");
  });
});

describe("static safety guards", () => {
  const source = readFileSync(MODULE_PATH, "utf8");
  it("imports only node:child_process, node:fs, node:path and node:url", () => {
    const specifiers = [...source.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gms)].map((m) => m[1]).sort();
    assert.deepEqual(specifiers, ["node:child_process", "node:fs", "node:path", "node:url"]);
  });
  it("contains no network primitives or dynamic code loading", () => {
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|node:(http|https|http2|net|tls|dns|dgram)|\brequire\s*\(|import\s*\(|\beval\s*\(|new Function/.test(source));
  });
  it("only allows read-only git subcommands, enforced at runtime", () => {
    assert.deepEqual([...ALLOWED_GIT_SUBCOMMANDS].sort(), ["diff", "diff-tree", "log", "merge-base", "rev-list", "rev-parse"]);
    for (const sub of ["show", "cat-file", "fetch", "checkout", "status", "config", "gc"]) {
      assert.throws(() => runGit(".", [sub]), (e) => e.code === "INTERNAL_DISALLOWED_GIT", sub);
    }
  });
  it("never requests patches or blob contents", () => {
    assert.ok(!/["']--patch["']|["']-p["']|["']--textconv["']|cat-file|["']show["']/.test(source));
  });
});

describe("schema and test validator", () => {
  it("schema only uses keywords the test validator understands", () => {
    assert.deepEqual(findUnsupportedKeywords(SCHEMA), []);
  });
  it("validator rejects wrong types, extras, missing fields and bad enums", () => {
    const schema = { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "integer", minimum: 1 }, b: { enum: ["x"] } } };
    assert.deepEqual(validate(schema, { a: 1, b: "x" }), []);
    assert.ok(validate(schema, { a: 0 }).length > 0);
    assert.ok(validate(schema, { a: "1" }).length > 0);
    assert.ok(validate(schema, {}).length > 0);
    assert.ok(validate(schema, { a: 1, c: 1 }).length > 0);
    assert.ok(validate(schema, { a: 1, b: "y" }).length > 0);
  });
});
