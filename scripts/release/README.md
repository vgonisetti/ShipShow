# Release analyzer

Compares two commits of a **local** git repository and prints deterministic JSON
(schema: [`schemas/release-analysis.schema.json`](../../schemas/release-analysis.schema.json), `schema_version` 1.x).

```
node scripts/release/analyze.mjs --from v1.0.0 --to v1.1.0 [--repo <dir>] [--out <file>]
```

Requires Node 22+ and git 2.30+. No dependencies. Run the tests with `node --test "tests/**/*.test.mjs"`.

| Option | Meaning |
|---|---|
| `--from <ref>` | Base commit-ish (tag, branch, SHA). Required. |
| `--to <ref>` | Target commit-ish. Default `HEAD`. |
| `--repo <dir>` | Repository directory. Default: current directory. |
| `--out <file>` | Write JSON to a file instead of stdout. Refused inside `.git` or inside the analyzed working tree (override: `--allow-out-in-repo`). |
| `--max-commits <n>` / `--max-files <n>` | Detail caps (defaults 1000 / 5000). Totals always cover everything. Truncation is reported in `warnings`. |

Exit codes: `0` ok, `1` internal error, `2` invalid arguments, `3` git/environment error
(`NOT_A_GIT_REPO`, `REF_NOT_FOUND`, `NO_MERGE_BASE`, `UNSAFE_REPOSITORY`, `GIT_NOT_FOUND`, ...).
Errors are printed to stderr as `error[CODE]: message`.

## What it does and does not do

- Runs only `rev-parse`, `merge-base`, `rev-list`, `log`, `diff` and `diff-tree` (enforced in code), with external diff,
  textconv, fsmonitor, pager, signature display and replace-refs disabled and all inherited `GIT_*` variables removed.
- Never reads file contents or patches: only paths, modes, line counts, commit metadata and messages.
- Never changes the repository, index, working tree or config. It does not look at uncommitted changes.
- Makes no network requests and sends nothing to any AI service.
- Omits secret-like paths (`.env*`, `*.pem`, `credentials/`, ...; only a count is reported), redacts token-like strings,
  emails and `Signed-off-by`-style trailers from messages, and emits no author identity, absolute path or timestamp.

## Semantics

- Commits: `from..to`. Files: diff from `merge-base(from, to)` to `to` (same as `from...to`).
  If no merge base exists: error `NO_MERGE_BASE` in a full repository; in a shallow repository a warning, a direct
  `from`→`to` diff and `range.complete: false`.

### File representation

```
path, old_path|null, status (added|modified|deleted|renamed|copied|type_changed), similarity|null,
binary, insertions|null, deletions|null (null for binaries and submodules),
old_mode, new_mode, is_symlink, is_submodule, category, area
```

`category` is one of `source, test, docs, config, ci, asset, lockfile, generated, other`;
`area` is the top-level directory (two levels under roots such as `src/`, `packages/`), or `(root)`.

### Candidate features

Heuristic only: a commit is a candidate when it is classified as a feature (`feat:` prefix or a leading verb such as
"add"/"implement") **and** touches source files; commits that merely add new source files are low confidence.
Each candidate lists commit SHAs, paths and machine-readable `reasons`.

## Git limitations

See `limitations` in the output. In short: rename/copy detection is heuristic; binaries have no line counts;
line counts are churn, not importance; the aggregate diff is not the sum of commits; merge commits have no per-commit
file list; shallow clones can make the merge base unknowable; submodules are pointer changes only; dates and tags are
not verified; paths and messages are untrusted text.
