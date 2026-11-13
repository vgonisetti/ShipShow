#!/usr/bin/env node
// Release analyzer: compare two commits of a LOCAL git repository and emit deterministic JSON.
//
// Safety properties (each is covered by tests in tests/release/):
//   * Executes only `git`, only allow-listed read-only subcommands (see ALLOWED_GIT_SUBCOMMANDS).
//   * Never reads file contents or patches: only paths, modes, line counts, commit metadata/messages.
//   * Never touches the working tree, index, refs or config of the analyzed repository.
//   * No network access and no AI calls: imports are limited to node:child_process/fs/path/url.
//   * Secret-looking paths are omitted; token-like strings and emails are redacted from messages.
//
// Output format: schemas/release-analysis.schema.json (schema_version 1.x).
// Documentation:  scripts/release/README.md

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TOOL_NAME = "release-analyzer";
export const TOOL_VERSION = "0.1.0";
export const SCHEMA_VERSION = "1.0.0";
export const MIN_GIT_VERSION = [2, 30, 0];

export const EXIT = Object.freeze({ OK: 0, INTERNAL: 1, USAGE: 2, GIT: 3 });

export class AnalyzerError extends Error {
  constructor(code, message, exitCode = EXIT.GIT) {
    super(message);
    this.name = "AnalyzerError";
    this.code = code;
    this.exitCode = exitCode;
  }
}
const usageError = (code, message) => new AnalyzerError(code, message, EXIT.USAGE);

export const USAGE = `Usage: node scripts/release/analyze.mjs --from <ref> [options]

Options:
  --from <ref>            Base commit-ish (tag, branch, SHA). Required.
  --to <ref>              Target commit-ish. Default: HEAD.
  --repo <dir>            Repository directory. Default: current directory.
  --out <file>            Write JSON to this file instead of stdout.
  --allow-out-in-repo     Permit --out inside the analyzed working tree (default: refused).
  --max-commits <n>       Maximum commits listed in detail (default 1000, max 100000).
  --max-files <n>         Maximum files listed in detail (default 5000, max 1000000).
  --source <git|github>   Context source: git (default) or github (enriches candidate features via PRs).
  --help                  Show this help.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 git/environment error.
`;

// ---------------------------------------------------------------------------------------------
// Argument parsing and validation
// ---------------------------------------------------------------------------------------------

const VALUE_OPTIONS = new Set(["from", "to", "repo", "out", "max-commits", "max-files", "source"]);
const FLAG_OPTIONS = new Set(["allow-out-in-repo", "help"]);

export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw usageError("INVALID_ARGUMENT", `Unexpected argument "${arg}".`);
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (FLAG_OPTIONS.has(name)) {
      if (eq !== -1) throw usageError("INVALID_ARGUMENT", `Option --${name} does not take a value.`);
      if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
      raw[name] = true;
      continue;
    }
    if (!VALUE_OPTIONS.has(name)) throw usageError("INVALID_ARGUMENT", `Unknown option "${arg}".`);
    if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
        throw usageError("INVALID_ARGUMENT", `Option --${name} requires a value.`);
      }
    }
    raw[name] = value;
  }
  return raw;
}

function parseBoundedInt(name, value, min, max) {
  if (!/^\d{1,9}$/.test(value)) throw usageError("INVALID_ARGUMENT", `--${name} must be an integer between ${min} and ${max}.`);
  const n = Number(value);
  if (n < min || n > max) throw usageError("INVALID_ARGUMENT", `--${name} must be an integer between ${min} and ${max}.`);
  return n;
}

export function validateRefSyntax(name, ref) {
  if (typeof ref !== "string" || ref.length === 0) throw usageError("INVALID_ARGUMENT", `--${name} must not be empty.`);
  if (ref.length > 256) throw usageError("INVALID_ARGUMENT", `--${name} is too long.`);
  if (ref.startsWith("-")) throw usageError("INVALID_ARGUMENT", `--${name} must not start with "-".`);
  if (/[\s\u0000-\u001f\u007f]/.test(ref)) {
    throw usageError("INVALID_ARGUMENT", `--${name} must not contain whitespace or control characters.`);
  }
  return ref;
}

export function normalizeOptions(raw) {
  if (raw.help) return { help: true };
  if (raw.from === undefined) throw usageError("INVALID_ARGUMENT", "--from is required.");
  const source = raw.source ?? "git";
  if (!["git", "github"].includes(source)) {
    throw usageError("INVALID_ARGUMENT", '--source must be "git" or "github".');
  }
  return {
    help: false,
    from: validateRefSyntax("from", raw.from),
    to: validateRefSyntax("to", raw.to ?? "HEAD"),
    repo: path.resolve(raw.repo ?? process.cwd()),
    out: raw.out === undefined ? null : raw.out,
    allowOutInRepo: raw["allow-out-in-repo"] === true,
    maxCommits: raw["max-commits"] === undefined ? 1000 : parseBoundedInt("max-commits", raw["max-commits"], 1, 100000),
    maxFiles: raw["max-files"] === undefined ? 5000 : parseBoundedInt("max-files", raw["max-files"], 1, 1000000),
    source,
    mockPrs: raw._mockPrs ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Hardened git runner
// ---------------------------------------------------------------------------------------------

export const ALLOWED_GIT_SUBCOMMANDS = Object.freeze(
  new Set(["rev-parse", "merge-base", "rev-list", "log", "diff", "diff-tree"]),
);

const GIT_GLOBAL_FLAGS = [
  "--no-optional-locks", // never write the index / take locks
  "--no-replace-objects", // ignore `git replace` refs that could rewrite history
  "-c", "core.fsmonitor=false",
  "-c", "core.pager=cat",
  "-c", "core.quotepath=false",
  "-c", "log.showSignature=false", // would invoke gpg
  "-c", "color.ui=false",
];

function gitEnvironment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith("GIT_")) env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_OPTIONAL_LOCKS = "0";
  env.LC_ALL = "C";
  return env;
}

const SPAWN_OPTIONS = {
  encoding: "utf8",
  maxBuffer: 512 * 1024 * 1024,
  timeout: 120_000,
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
};

export function runGit(repo, args) {
  const subcommand = args[0];
  if (!ALLOWED_GIT_SUBCOMMANDS.has(subcommand)) {
    throw new AnalyzerError("INTERNAL_DISALLOWED_GIT", `git subcommand "${subcommand}" is not allowed.`, EXIT.INTERNAL);
  }
  const result = spawnSync("git", [...GIT_GLOBAL_FLAGS, "-C", repo, ...args], { ...SPAWN_OPTIONS, env: gitEnvironment() });
  if (result.error) {
    if (result.error.code === "ENOENT") throw new AnalyzerError("GIT_NOT_FOUND", "The git executable was not found on PATH.");
    throw new AnalyzerError("GIT_FAILED", `git ${subcommand} failed to run: ${result.error.message}`);
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function requireOk(result, what) {
  if (result.status !== 0) {
    throw new AnalyzerError("GIT_FAILED", `git ${what} failed (exit ${result.status}): ${result.stderr.trim().split("\n")[0] ?? ""}`);
  }
  return result.stdout;
}

export function checkGitVersion() {
  const result = spawnSync("git", ["--version"], { ...SPAWN_OPTIONS, env: gitEnvironment() });
  if (result.error) {
    if (result.error.code === "ENOENT") throw new AnalyzerError("GIT_NOT_FOUND", "The git executable was not found on PATH.");
    throw new AnalyzerError("GIT_FAILED", `git --version failed: ${result.error.message}`);
  }
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(result.stdout);
  if (!match) throw new AnalyzerError("GIT_FAILED", "Could not determine the git version.");
  const version = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  for (let i = 0; i < 3; i++) {
    if (version[i] > MIN_GIT_VERSION[i]) return version;
    if (version[i] < MIN_GIT_VERSION[i]) {
      throw new AnalyzerError("GIT_TOO_OLD", `git ${MIN_GIT_VERSION.join(".")} or newer is required (found ${version.join(".")}).`);
    }
  }
  return version;
}

export function inspectRepo(repo) {
  if (!existsSync(repo) || !statSync(repo).isDirectory()) {
    throw usageError("INVALID_ARGUMENT", "--repo must be an existing directory.");
  }
  const gitDir = runGit(repo, ["rev-parse", "--absolute-git-dir"]);
  if (gitDir.status !== 0) {
    if (/dubious ownership|safe\.directory/i.test(gitDir.stderr)) {
      throw new AnalyzerError(
        "UNSAFE_REPOSITORY",
        "git refuses to read this repository because of its ownership (safe.directory). The analyzer will not change git config; review the repository and configure it yourself if you trust it.",
      );
    }
    throw new AnalyzerError("NOT_A_GIT_REPO", "--repo is not inside a git repository.");
  }
  const top = runGit(repo, ["rev-parse", "--show-toplevel"]);
  const shallow = requireOk(runGit(repo, ["rev-parse", "--is-shallow-repository"]), "rev-parse --is-shallow-repository").trim() === "true";
  return {
    gitDir: gitDir.stdout.trim(),
    toplevel: top.status === 0 ? top.stdout.trim() : null, // null for bare repositories
    shallow,
  };
}

function resolveCommit(repo, name, ref, shallow) {
  const result = runGit(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);
  const sha = result.stdout.trim();
  if (result.status !== 0 || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) {
    const hint = shallow ? " The repository is shallow; fetch more history (for example `git fetch --deepen`) and retry." : "";
    throw new AnalyzerError("REF_NOT_FOUND", `Cannot resolve --${name} "${ref}" to a commit.${hint}`);
  }
  return sha;
}

// ---------------------------------------------------------------------------------------------
// --out validation
// ---------------------------------------------------------------------------------------------

function isInside(base, target) {
  const rel = path.relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function validateOutputTarget(out, info, allowInRepo) {
  const abs = path.resolve(out);
  const parent = path.dirname(abs);
  if (!existsSync(parent) || !statSync(parent).isDirectory()) {
    throw usageError("INVALID_ARGUMENT", "--out: the parent directory does not exist.");
  }
  if (existsSync(abs) && statSync(abs).isDirectory()) throw usageError("INVALID_ARGUMENT", "--out must be a file path, not a directory.");
  const target = path.join(realpathSync.native(parent), path.basename(abs));
  if (isInside(realpathSync.native(info.gitDir), target)) {
    throw usageError("INVALID_ARGUMENT", "--out must not point inside the repository's .git directory.");
  }
  if (info.toplevel && !allowInRepo && isInside(realpathSync.native(info.toplevel), target)) {
    throw usageError("INVALID_ARGUMENT", "--out points inside the analyzed working tree, which would modify it. Choose a path outside the repository or pass --allow-out-in-repo.");
  }
  return target;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers: sensitive paths, redaction, categories, areas, classification
// ---------------------------------------------------------------------------------------------

const SENSITIVE_DIRS = new Set(["secrets", "secret", "credentials", "credential", ".ssh", ".aws", ".gnupg"]);

export function isSensitivePath(p) {
  const lower = p.toLowerCase();
  const segments = lower.split("/");
  const base = segments[segments.length - 1];
  if (segments.slice(0, -1).some((s) => SENSITIVE_DIRS.has(s))) return true;
  if (/^\.env(\..*)?$/.test(base) && !/\.(example|sample|template|dist)$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk)$/.test(base)) return true;
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(base)) return true;
  if (/^(secrets?|credentials?)(\.[a-z0-9]+)?$/.test(base)) return true;
  if (/^(\.npmrc|\.netrc|\.pgpass|\.pypirc|\.htpasswd)$/.test(base)) return true;
  if (/service[-_]?account.*\.json$/.test(base)) return true;
  if (/\.(tfstate|tfvars)(\.backup)?$/.test(base)) return true;
  return false;
}

const REDACTION_RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_TOKEN]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[REDACTED_JWT]"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/gi, "[REDACTED_URL_CREDENTIALS]@"],
  [/\b(api[_-]?key|secret|token|passw(?:or)?d|authorization)(\s*[:=]\s*)(["']?)[^\s"']{6,}\3/gi, (_m, key) => `${key}=[REDACTED]`],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]"],
];
const PII_TRAILER = /^(co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by|reported-by|suggested-by):.*$/gim;
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

/** Redact token-like strings, emails and PII trailers; strip control and bidi-override characters. */
export function redactText(input) {
  let count = 0;
  let text = String(input).replace(UNSAFE_TEXT_CHARS, "");
  text = text.replace(PII_TRAILER, () => {
    count++;
    return "";
  });
  for (const [pattern, replacement] of REDACTION_RULES) {
    text = text.replace(pattern, (...args) => {
      count++;
      return typeof replacement === "function" ? replacement(...args) : replacement;
    });
  }
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), count };
}

export const CATEGORIES = ["source", "test", "docs", "config", "ci", "asset", "lockfile", "generated", "other"];
const LOCKFILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json", "cargo.lock", "uv.lock", "poetry.lock", "pipfile.lock", "go.sum", "gemfile.lock", "composer.lock", "bun.lockb", "mix.lock", "pubspec.lock", "flake.lock"]);
const GENERATED_DIRS = new Set(["node_modules", "dist", "build", "vendor", ".next", ".nuxt", "coverage", "__pycache__", ".gradle"]);
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e", "__mocks__", "__snapshots__"]);
const DOC_EXT = new Set(["md", "mdx", "rst", "adoc", "txt"]);
const ASSET_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "svg", "mp4", "mov", "webm", "mp3", "wav", "ogg", "flac", "woff", "woff2", "ttf", "otf", "eot", "pdf"]);
const SOURCE_EXT = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "py", "go", "rs", "java", "kt", "swift", "rb", "php", "cs", "c", "cc", "cpp", "h", "hpp", "vue", "svelte", "astro", "html", "htm", "css", "scss", "sass", "less", "sql", "sh", "ps1", "dart", "lua", "ex", "exs", "scala", "m", "mm"]);
const CONFIG_EXT = new Set(["json", "yaml", "yml", "toml", "ini", "cfg", "conf", "xml", "properties"]);

export function categorize(filePath) {
  const lower = filePath.toLowerCase();
  const segments = lower.split("/");
  const base = segments[segments.length - 1];
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
  const dirs = segments.slice(0, -1);
  if (LOCKFILES.has(base)) return "lockfile";
  if (dirs.some((d) => GENERATED_DIRS.has(d)) || /\.min\.(js|css)$/.test(base) || base.endsWith(".map")) return "generated";
  if (dirs[0] === ".github" || dirs[0] === ".circleci" || base === ".gitlab-ci.yml" || base === "jenkinsfile") return "ci";
  if (dirs.some((d) => TEST_DIRS.has(d)) || /\.(test|spec)\.[a-z0-9]+$/.test(base) || /_test\.(go|py|rb|exs?)$/.test(base) || /^test_.*\.py$/.test(base)) return "test";
  if (dirs.some((d) => d === "docs" || d === "doc") || DOC_EXT.has(ext) || /^(license|licence|notice|changelog|readme|contributing|authors)(\.|$)/.test(base)) return "docs";
  if (ASSET_EXT.has(ext)) return "asset";
  if (SOURCE_EXT.has(ext)) return "source";
  if (CONFIG_EXT.has(ext) || base.startsWith(".") || /\.config\./.test(base)) return "config";
  return "other";
}

const TWO_LEVEL_ROOTS = new Set(["src", "app", "lib", "packages", "apps", "services", "components", "pages", "cmd", "internal", "server", "client", "web", "modules", "features"]);

export function areaOf(filePath) {
  const segments = filePath.split("/");
  if (segments.length === 1) return "(root)";
  if (TWO_LEVEL_ROOTS.has(segments[0].toLowerCase()) && segments.length >= 3) return `${segments[0]}/${segments[1]}`;
  return segments[0];
}

const CONVENTIONAL = /^(feat|feature|fix|docs|test|tests|chore|build|ci|refactor|perf|style|revert)(\([^)]*\))?(!)?:\s*(.+)$/i;
const CONVENTIONAL_MAP = { feat: "feature", feature: "feature", fix: "fix", docs: "docs", test: "test", tests: "test", chore: "chore", build: "chore", ci: "chore", style: "chore", refactor: "refactor", perf: "perf", revert: "other" };
const FEATURE_KEYWORD = /^(add|adds|added|introduce|introduces|implement|implements|support|supports)\b/i;
const FIX_KEYWORD = /^(fix|fixes|fixed|resolve|resolves|resolved)\b/i;

/**
 * @param {{subject: string, isMerge: boolean, files: Array<{category: string}>}} commit
 * @returns {{classification: string, conventional_type: string|null, title: string, basis: 'merge'|'conventional'|'files'|'keyword'|'none'}}
 */
export function classifyCommit({ subject, isMerge, files }) {
  const conventional = CONVENTIONAL.exec(subject);
  const conventionalType = conventional ? conventional[1].toLowerCase() : null;
  const title = conventional ? conventional[4].trim() : subject;
  if (isMerge) return { classification: "merge", conventional_type: conventionalType, title, basis: "merge" };
  if (conventionalType) return { classification: CONVENTIONAL_MAP[conventionalType], conventional_type: conventionalType, title, basis: "conventional" };
  if (files.length > 0) {
    if (files.every((f) => f.category === "docs")) return { classification: "docs", conventional_type: null, title, basis: "files" };
    if (files.every((f) => f.category === "test")) return { classification: "test", conventional_type: null, title, basis: "files" };
    if (files.every((f) => ["lockfile", "ci", "config", "generated"].includes(f.category))) return { classification: "chore", conventional_type: null, title, basis: "files" };
  }
  if (FEATURE_KEYWORD.test(subject)) return { classification: "feature", conventional_type: null, title, basis: "keyword" };
  if (FIX_KEYWORD.test(subject)) return { classification: "fix", conventional_type: null, title, basis: "keyword" };
  return { classification: "other", conventional_type: null, title, basis: "none" };
}

export function extractPrRefs(subject, body) {
  const refs = new Set();
  for (const m of subject.matchAll(/Merge pull request #(\d{1,9})\b/g)) refs.add(Number(m[1]));
  for (const m of subject.matchAll(/\(#(\d{1,9})\)\s*$/gm)) refs.add(Number(m[1]));
  for (const m of body.matchAll(/Merge pull request #(\d{1,9})\b/g)) refs.add(Number(m[1]));
  return [...refs].sort((a, b) => a - b).slice(0, 5);
}

// ---------------------------------------------------------------------------------------------
// Git output parsers (NUL-delimited formats; safe for any path)
// ---------------------------------------------------------------------------------------------

const STATUS_NAMES = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "copied", T: "type_changed" };

/** Parse `git diff --raw -z` output. */
export function parseRawDiff(output) {
  const tokens = output.split("\0");
  const entries = [];
  for (let i = 0; i < tokens.length; ) {
    const header = tokens[i++];
    if (header === "" || header === undefined) continue;
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])(\d*)$/.exec(header);
    if (!m) throw new AnalyzerError("PARSE_ERROR", "Unexpected output from git diff --raw.", EXIT.INTERNAL);
    const letter = m[3];
    const status = STATUS_NAMES[letter];
    if (!status) throw new AnalyzerError("PARSE_ERROR", `Unexpected diff status "${letter}".`, EXIT.INTERNAL);
    let oldPath = null;
    let filePath;
    if (letter === "R" || letter === "C") {
      oldPath = tokens[i++];
      filePath = tokens[i++];
    } else {
      filePath = tokens[i++];
    }
    if (filePath === undefined) throw new AnalyzerError("PARSE_ERROR", "Truncated output from git diff --raw.", EXIT.INTERNAL);
    entries.push({ status, similarity: m[4] === "" ? null : Number(m[4]), path: filePath, oldPath, oldMode: m[1], newMode: m[2] });
  }
  return entries;
}

/** Parse `git diff --numstat -z` output into Map(path -> {ins, del, binary}). Totals are summed per path. */
export function parseNumstat(output) {
  const tokens = output.split("\0");
  const stats = new Map();
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i++];
    if (token === "" || token === undefined) continue;
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if (!m) throw new AnalyzerError("PARSE_ERROR", "Unexpected output from git diff --numstat.", EXIT.INTERNAL);
    let key = m[3];
    if (key === "") {
      i++; // old path
      key = tokens[i++];
    }
    const binary = m[1] === "-" || m[2] === "-";
    const previous = stats.get(key) ?? { ins: 0, del: 0, binary: false };
    stats.set(key, {
      ins: previous.ins + (binary ? 0 : Number(m[1])),
      del: previous.del + (binary ? 0 : Number(m[2])),
      binary: previous.binary || binary,
    });
  }
  return stats;
}

/** Parse `git diff-tree --name-status -z` output. */
export function parseNameStatus(output) {
  const tokens = output.split("\0");
  const entries = [];
  for (let i = 0; i < tokens.length; ) {
    const statusToken = tokens[i++];
    if (!statusToken) continue;
    const letter = statusToken[0];
    const status = STATUS_NAMES[letter];
    if (!status) throw new AnalyzerError("PARSE_ERROR", `Unexpected diff status "${letter}".`, EXIT.INTERNAL);
    let oldPath = null;
    let filePath;
    if (letter === "R" || letter === "C") {
      oldPath = tokens[i++];
      filePath = tokens[i++];
    } else {
      filePath = tokens[i++];
    }
    if (filePath === undefined) throw new AnalyzerError("PARSE_ERROR", "Truncated output from git diff-tree.", EXIT.INTERNAL);
    entries.push({ status, path: filePath, oldPath });
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------------------------

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "-M"];
const compareStrings = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const LIMITATIONS = Object.freeze([
  "Renames and copies are detected heuristically (about 50% similarity; copies are not detected; detection is skipped above git's rename limit). A heavily edited rename appears as an add plus a delete.",
  "Binary files have no line counts and are identified by git heuristics and .gitattributes; the analyzer cannot say what changed inside them.",
  "Line counts measure churn, not importance; they include formatting, line-ending and generated-file noise.",
  "The aggregate file list is the diff from the merge base to the target, not the sum of individual commits; reverted changes cancel out.",
  "Merge commits have no per-commit file list; their effect is only visible in the aggregate diff. Squash merges hide the original commit granularity.",
  "In shallow repositories the merge base may be unknowable; results can then be incomplete (see range.complete and warnings).",
  "Submodules appear only as a pointer change without line statistics.",
  "Commit dates are author dates and can be forged; tags and signatures are not verified.",
  "Paths with non-UTF-8 bytes are decoded with replacement characters.",
  "Commit messages and paths are untrusted text; conventional-commit prefixes and keywords are hints, not facts. Feature candidates are heuristics.",
]);

function emptyCounts(keys) {
  return Object.fromEntries(keys.map((k) => [k, 0]));
}

export function analyze(options) {
  const { from, to = "HEAD", repo, maxCommits = 1000, maxFiles = 5000, source = "git", mockPrs = null } = options;
  checkGitVersion();
  const info = inspectRepo(repo);
  const warnings = [];
  const warn = (code, severity, message) => warnings.push({ code, severity, message });
  let redactionCount = 0;
  const redact = (text) => {
    const r = redactText(text);
    redactionCount += r.count;
    return r.text;
  };

  const prMap = new Map();
  if (source === "github") {
    if (mockPrs && Array.isArray(mockPrs)) {
      for (const pr of mockPrs) prMap.set(Number(pr.number), pr);
    } else {
      try {
        const ghRes = spawnSync(
          "gh",
          ["pr", "list", "--state", "merged", "--json", "number,title,body,labels,author,mergedAt", "--limit", "100"],
          { cwd: repo, encoding: "utf8", windowsHide: true }
        );
        if (ghRes.status === 0 && ghRes.stdout.trim()) {
          const list = JSON.parse(ghRes.stdout);
          if (Array.isArray(list)) {
            for (const pr of list) prMap.set(Number(pr.number), pr);
          }
        } else {
          warn("github_context_unavailable", "warning", "GitHub PR context could not be retrieved via gh CLI; using local git heuristics.");
        }
      } catch {
        warn("github_context_unavailable", "warning", "GitHub PR context could not be retrieved; using local git heuristics.");
      }
    }
  }

  const fromSha = resolveCommit(repo, "from", from, info.shallow);
  const toSha = resolveCommit(repo, "to", to, info.shallow);
  if (info.shallow) warn("shallow_repository", "warning", "The repository is shallow; history before the shallow boundary is unavailable.");

  // Merge base
  let baseSha = null;
  if (fromSha === toSha) baseSha = fromSha;
  else {
    const mb = runGit(repo, ["merge-base", fromSha, toSha]);
    if (mb.status === 0) baseSha = mb.stdout.trim();
    else if (mb.status !== 1) requireOk(mb, "merge-base");
  }
  if (baseSha === null) {
    if (!info.shallow) {
      throw new AnalyzerError("NO_MERGE_BASE", "The two refs share no common ancestor (unrelated histories).");
    }
    warn("base_unavailable", "warning", "No merge base could be determined in this shallow repository; falling back to a direct diff between the two commits. Results may be incomplete.");
  }
  const fromIsAncestor = baseSha === null ? null : baseSha === fromSha;

  // Commits
  const range = `${fromSha}..${toSha}`;
  const commitCount = Number(requireOk(runGit(repo, ["rev-list", "--count", range]), "rev-list --count").trim());
  if (commitCount === 0) {
    const swapped = fromSha !== toSha && baseSha === toSha;
    warn(swapped ? "refs_possibly_swapped" : "empty_range", "warning", swapped ? "--to is an ancestor of --from, so the range is empty. Did you swap the refs?" : "The range contains no commits.");
  }
  const included = Math.min(commitCount, maxCommits);
  if (commitCount > included) warn("commits_truncated", "warning", `The range has ${commitCount} commits; only the newest ${included} are listed in detail.`);

  const commits = [];
  if (included > 0) {
    const log = requireOk(
      runGit(repo, ["log", "-z", "--topo-order", "--reverse", "--no-color", "--no-show-signature", `--max-count=${included}`, "--format=%H%n%P%n%aI%n%B", range]),
      "log",
    );
    for (const record of log.split("\0")) {
      if (record.trim() === "") continue;
      const lines = record.replace(/^\n+/, "").split("\n");
      const sha = lines[0];
      if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) throw new AnalyzerError("PARSE_ERROR", "Unexpected output from git log.", EXIT.INTERNAL);
      const parents = lines[1] === "" ? [] : lines[1].split(" ");
      const authoredAt = lines[2];
      const message = lines.slice(3).join("\n");
      const firstNewline = message.indexOf("\n");
      const rawSubject = firstNewline === -1 ? message : message.slice(0, firstNewline);
      const rawBody = firstNewline === -1 ? "" : message.slice(firstNewline + 1);
      commits.push({ sha, parents, authoredAt, subject: redact(rawSubject).slice(0, 200), body: redact(rawBody).slice(0, 1000) });
    }
  }

  // Aggregate diff (metadata only; never patches)
  const diffFrom = baseSha ?? fromSha;
  const rawResult = runGit(repo, ["diff", "--raw", "-z", "--no-abbrev", ...DIFF_FLAGS, diffFrom, toSha]);
  const numResult = runGit(repo, ["diff", "--numstat", "-z", ...DIFF_FLAGS, diffFrom, toSha]);
  const rawEntries = parseRawDiff(requireOk(rawResult, "diff --raw"));
  const stats = parseNumstat(requireOk(numResult, "diff --numstat"));
  if (/rename detection was skipped/i.test(rawResult.stderr + numResult.stderr)) {
    warn("rename_detection_limited", "warning", "git skipped rename detection because the change set is too large; renames may appear as add + delete.");
  }

  let sensitiveExcluded = 0;
  const allFiles = [];
  for (const entry of rawEntries) {
    if (isSensitivePath(entry.path) || (entry.oldPath !== null && isSensitivePath(entry.oldPath))) {
      sensitiveExcluded++;
      continue;
    }
    const isSubmodule = entry.oldMode === "160000" || entry.newMode === "160000";
    const stat = stats.get(entry.path);
    const binary = !isSubmodule && stat !== undefined && stat.binary;
    const hasLines = !isSubmodule && !binary && stat !== undefined;
    allFiles.push({
      path: entry.path,
      old_path: entry.oldPath,
      status: entry.status,
      similarity: entry.similarity,
      binary,
      insertions: hasLines ? stat.ins : null,
      deletions: hasLines ? stat.del : null,
      old_mode: entry.oldMode,
      new_mode: entry.newMode,
      is_symlink: entry.oldMode === "120000" || entry.newMode === "120000",
      is_submodule: isSubmodule,
      category: categorize(entry.path),
      area: areaOf(entry.path),
    });
  }
  allFiles.sort((a, b) => compareStrings(a.path, b.path));

  // Totals and areas (over all non-sensitive files, before any truncation)
  const totals = {
    files_changed: allFiles.length,
    insertions: 0,
    deletions: 0,
    binary_files: 0,
    by_status: emptyCounts(Object.values(STATUS_NAMES)),
    by_category: emptyCounts(CATEGORIES),
  };
  const areaMap = new Map();
  for (const f of allFiles) {
    totals.insertions += f.insertions ?? 0;
    totals.deletions += f.deletions ?? 0;
    if (f.binary) totals.binary_files++;
    totals.by_status[f.status]++;
    totals.by_category[f.category]++;
    const a = areaMap.get(f.area) ?? { area: f.area, files: 0, insertions: 0, deletions: 0 };
    a.files++;
    a.insertions += f.insertions ?? 0;
    a.deletions += f.deletions ?? 0;
    areaMap.set(f.area, a);
  }
  const areas = [...areaMap.values()].sort((a, b) => b.files - a.files || compareStrings(a.area, b.area));
  let files = allFiles;
  if (allFiles.length > maxFiles) {
    files = allFiles.slice(0, maxFiles);
    warn("files_truncated", "warning", `${allFiles.length} files changed; only the first ${maxFiles} (by path) are listed. Totals cover all files.`);
  }

  // Per-commit files, classification, candidate features
  const commitPrMap = new Map();
  for (const c of commits) {
    commitPrMap.set(c.sha, extractPrRefs(c.subject, c.body));
  }

  // When source is github, propagate PR refs from merge commits to merged branch commits
  if (source === "github") {
    for (const c of commits) {
      if (c.parents.length > 1) {
        const parentPrs = commitPrMap.get(c.sha) || [];
        if (parentPrs.length > 0) {
          const queue = c.parents.slice(1);
          const visited = new Set();
          while (queue.length > 0) {
            const sha = queue.shift();
            if (!sha || visited.has(sha) || sha === baseSha) continue;
            visited.add(sha);
            const branchPrs = commitPrMap.get(sha);
            if (branchPrs) {
              for (const pr of parentPrs) {
                if (!branchPrs.includes(pr)) branchPrs.push(pr);
              }
              const parentCommit = commits.find((x) => x.sha === sha);
              if (parentCommit) queue.push(...parentCommit.parents);
            }
          }
        }
      }
    }
  }

  const outCommits = [];
  const candidates = [];
  for (const c of commits) {
    const isMerge = c.parents.length > 1;
    let commitFiles = [];
    if (!isMerge) {
      const dt = runGit(repo, ["diff-tree", "-r", "-z", "--root", "--no-commit-id", "--name-status", ...DIFF_FLAGS, c.sha]);
      for (const e of parseNameStatus(requireOk(dt, "diff-tree"))) {
        if (isSensitivePath(e.path) || (e.oldPath !== null && isSensitivePath(e.oldPath))) continue;
        commitFiles.push({ path: e.path, old_path: e.oldPath, status: e.status, category: categorize(e.path) });
      }
      commitFiles.sort((a, b) => compareStrings(a.path, b.path));
    }
    let cls = classifyCommit({ subject: c.subject, isMerge, files: commitFiles });
    const prRefs = (commitPrMap.get(c.sha) || extractPrRefs(c.subject, c.body)).slice(0, 5).sort((a, b) => a - b);

    if (source === "github" && prRefs.length > 0) {
      for (const prNum of prRefs) {
        const pr = prMap.get(prNum);
        if (pr && pr.title) {
          const prCls = classifyCommit({ subject: pr.title, isMerge: false, files: commitFiles });
          if (prCls.classification === "feature" && cls.classification !== "feature") {
            cls = prCls;
            break;
          }
        }
      }
    }
    outCommits.push({
      sha: c.sha,
      parents: c.parents,
      is_merge: isMerge,
      authored_at: c.authoredAt,
      subject: c.subject,
      body: c.body,
      classification: cls.classification,
      conventional_type: cls.conventional_type,
      pr_refs: prRefs,
      files_available: !isMerge,
      files: commitFiles,
    });

    const sourceFiles = commitFiles.filter((f) => f.category === "source");
    const addedSource = sourceFiles.some((f) => f.status === "added");
    if (isMerge || sourceFiles.length === 0) continue;
    let confidence = null;
    const reasons = [];
    if (cls.classification === "feature") {
      if (cls.basis === "conventional") {
        reasons.push("conventional_commit_feat");
        confidence = addedSource ? "high" : "medium";
      } else {
        reasons.push("subject_keyword_feature");
        confidence = addedSource ? "medium" : "low";
      }
      if (addedSource) reasons.push("added_source_file");
      reasons.push("touches_source_files");
    } else if (cls.classification === "other" && addedSource) {
      confidence = "low";
      reasons.push("added_source_file", "touches_source_files");
    }
    if (confidence !== null) {
      candidates.push({
        id: `cf-${candidates.length + 1}`,
        title: cls.title.slice(0, 200),
        confidence,
        reasons,
        commit_shas: [c.sha],
        paths: sourceFiles.slice(0, 20).map((f) => f.path),
        paths_truncated: sourceFiles.length > 20,
        pr_refs: prRefs,
      });
    }
  }

  if (sensitiveExcluded > 0) warn("sensitive_paths_excluded", "info", `${sensitiveExcluded} file(s) with secret-like paths were omitted from the output.`);
  if (redactionCount > 0) warn("redactions_applied", "info", `${redactionCount} token-like string(s), email address(es) or PII trailer(s) were redacted from commit messages.`);

  return {
    schema_version: SCHEMA_VERSION,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    repository: { shallow: info.shallow },
    range: {
      from: { input: from, sha: fromSha },
      to: { input: to, sha: toSha },
      base_sha: baseSha,
      from_is_ancestor_of_to: fromIsAncestor,
      commit_count: commitCount,
      commits_included: outCommits.length,
      complete: baseSha !== null,
    },
    commits: outCommits,
    files,
    totals,
    areas,
    candidate_features: candidates,
    excluded: { sensitive_paths: sensitiveExcluded },
    warnings,
    limitations: [...LIMITATIONS],
  };
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

export function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  try {
    const options = normalizeOptions(parseArgs(argv));
    if (options.help) {
      io.stdout.write(USAGE);
      return EXIT.OK;
    }
    let outTarget = null;
    if (options.out !== null) {
      checkGitVersion();
      outTarget = validateOutputTarget(options.out, inspectRepo(options.repo), options.allowOutInRepo);
    }
    const text = `${JSON.stringify(analyze(options), null, 2)}\n`;
    if (outTarget) writeFileSync(outTarget, text, "utf8");
    else io.stdout.write(text);
    return EXIT.OK;
  } catch (error) {
    if (error instanceof AnalyzerError) {
      io.stderr.write(`error[${error.code}]: ${error.message}\n`);
      return error.exitCode;
    }
    io.stderr.write(`error[INTERNAL]: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.INTERNAL;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main();
}
// fileURLToPath is re-exported for tests that need the module's own path.
export const MODULE_PATH = fileURLToPath(import.meta.url);
