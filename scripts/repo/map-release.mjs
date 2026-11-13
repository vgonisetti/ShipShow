#!/usr/bin/env node
// scripts/repo/map-release.mjs
// CLI command for Evidence-Grounded Repository-to-Animation Planning (ShipShow Phase 11.0).
//
// Usage:
//   node scripts/repo/map-release.mjs --repo <path> --from <ref> [--to <ref>] --out <dir> [options]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { analyzeRepositoryArchitecture, assertSafeRepoPath } from "./analyze-architecture.mjs";
import {
  buildComponentDependencyScene,
  buildEventFlowScene,
  buildImpactMapScene,
  buildDraftStoryboard,
} from "./propose-diagrams.mjs";

export const TOOL_NAME = "map-release";
export const TOOL_VERSION = "0.1.0";

export const EXIT = Object.freeze({
  OK: 0,
  INTERNAL: 1,
  USAGE: 2,
  ERROR: 3,
});

export class MapReleaseError extends Error {
  constructor(code, message, exitCode = EXIT.ERROR) {
    super(message);
    this.name = "MapReleaseError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

const usageError = (code, message) => new MapReleaseError(code, message, EXIT.USAGE);
const dataError = (code, message) => new MapReleaseError(code, message, EXIT.ERROR);

export const USAGE = `Usage: shipshow map-release --from <ref> --out <dir> [options]

Analyzes repository structure, dependencies, and release diff to generate
evidence-grounded candidate architecture diagrams and a draft storyboard.

Options:
  --from <ref>            Base commit-ish (tag, branch, SHA). Required.
  --to <ref>              Target commit-ish. Default: HEAD.
  --repo <dir>            Path to repository. Default: current directory.
  --out <dir>             Output directory for graph and draft proposals. Required.
  --format <16:9|9:16>    Target video canvas format (default: 16:9).
  --platform-profile <profile> Platform safe-zone profile (universal, youtube_shorts, instagram_reels, tiktok, linkedin_vertical). Sets format to 9:16.
  --caption-style <style> Caption animation style: kinetic_pop (default), karaoke_glow, subtle_clean.
  --caption-position <pos> Caption placement: lower_third (default), center.
  --bgm-track <path>      Background music audio file path, or "none" (default: assets/audio/ambient_subtle.wav).
  --source <git|github>   Release context source: git (default) or github (queries merged PRs).
  --allow-out-in-repo     Permit --out inside the analyzed repository directory.
  --help, -h              Show this help message.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 analysis error.
`;

const VALUE_OPTIONS = new Set([
  "from",
  "to",
  "repo",
  "out",
  "format",
  "platform-profile",
  "caption-style",
  "caption-position",
  "bgm-track",
  "source",
]);
const FLAG_OPTIONS = new Set(["allow-out-in-repo", "help", "h"]);

export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--") && !arg.startsWith("-")) {
      throw usageError("INVALID_ARGUMENT", `Unexpected positional argument "${arg}".`);
    }
    const eq = arg.indexOf("=");
    let name = arg.startsWith("--") ? arg.slice(2) : arg.slice(1);
    if (eq !== -1) {
      name = arg.startsWith("--") ? arg.slice(2, eq) : arg.slice(1, eq);
    }
    if (name === "h") name = "help";

    if (FLAG_OPTIONS.has(name)) {
      if (eq !== -1) throw usageError("INVALID_ARGUMENT", `Flag --${name} does not take a value.`);
      raw[name] = true;
      continue;
    }

    if (VALUE_OPTIONS.has(name)) {
      let val;
      if (eq !== -1) {
        val = arg.slice(eq + 1);
      } else {
        if (i + 1 >= argv.length || argv[i + 1].startsWith("-")) {
          throw usageError("INVALID_ARGUMENT", `Option --${name} requires a value.`);
        }
        val = argv[++i];
      }
      if (val === "") throw usageError("INVALID_ARGUMENT", `Option --${name} cannot be empty.`);
      raw[name] = val;
      continue;
    }

    throw usageError("INVALID_ARGUMENT", `Unknown option "${arg}".`);
  }
  return raw;
}

export function resolveGitHubContext({ repoRoot, fromRef, toRef, mockPrs = null }) {
  if (mockPrs !== null && Array.isArray(mockPrs)) {
    return {
      enabled: true,
      repository: process.env.GITHUB_REPOSITORY || "mock/repo",
      pull_requests: mockPrs.map((pr) => ({
        number: Number(pr.number),
        title: String(pr.title || ""),
        body: String(pr.body || ""),
        labels: Array.isArray(pr.labels) ? pr.labels.map((l) => (typeof l === "string" ? l : l.name || String(l))) : [],
        author: typeof pr.author === "string" ? pr.author : (pr.author?.login || ""),
        merged_at: pr.merged_at ?? pr.mergedAt ?? null,
      })),
    };
  }

  let repoSlug = process.env.GITHUB_REPOSITORY || null;
  if (!repoSlug) {
    try {
      const gitRemote = spawnSync("git", ["config", "--get", "remote.origin.url"], {
        cwd: repoRoot,
        encoding: "utf8",
        windowsHide: true,
      });
      if (gitRemote.status === 0 && gitRemote.stdout.trim()) {
        const url = gitRemote.stdout.trim();
        const m = url.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
        if (m) repoSlug = `${m[1]}/${m[2]}`;
      }
    } catch {
      // Ignore git errors
    }
  }

  try {
    const ghRes = spawnSync(
      "gh",
      ["pr", "list", "--state", "merged", "--json", "number,title,body,labels,author,mergedAt", "--limit", "100"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        windowsHide: true,
      }
    );
    if (ghRes.status === 0 && ghRes.stdout.trim()) {
      const rawPrs = JSON.parse(ghRes.stdout);
      if (Array.isArray(rawPrs)) {
        const prs = rawPrs.map((pr) => ({
          number: Number(pr.number),
          title: String(pr.title || ""),
          body: String(pr.body || ""),
          labels: Array.isArray(pr.labels) ? pr.labels.map((l) => (typeof l === "string" ? l : l.name || String(l))) : [],
          author: typeof pr.author === "string" ? pr.author : (pr.author?.login || ""),
          merged_at: pr.mergedAt ?? pr.merged_at ?? null,
        }));
        return {
          enabled: true,
          repository: repoSlug,
          pull_requests: prs,
        };
      }
    }
  } catch {
    // gh not found or offline
  }

  return {
    enabled: false,
    repository: repoSlug,
    pull_requests: [],
  };
}

export function generateValidationReportMarkdown(graph, proposals) {
  let githubSection = "";
  if (graph.github) {
    if (graph.github.enabled && graph.github.pull_requests.length > 0) {
      const prRows = graph.github.pull_requests
        .map((pr) => `| #${pr.number} | ${pr.title} | ${pr.author} | ${pr.labels.join(", ") || "-"} | ${pr.merged_at || "-"} |`)
        .join("\n");
      githubSection = `\n## GitHub Context & Pull Requests (${graph.github.pull_requests.length} Merged)\n- **Repository**: \`${graph.github.repository || "unknown"}\`\n\n| PR # | Title | Author | Labels | Merged At |\n|---|---|---|---|---|\n${prRows}\n`;
    } else {
      githubSection = `\n## GitHub Context\n- **Status**: ${graph.github.enabled ? "No merged PRs found" : "Offline / Unavailable (git local heuristics used)"}\n`;
    }
  }

  return `# Architecture & Release Mapping Report

## Repository Overview
- **Repository**: \`${graph.repository.path}\`
- **Release Range**: \`${graph.repository.from_ref}..${graph.repository.to_ref}\`
- **Commits**: ${graph.repository.commit_count}
- **Changed Files**: ${graph.repository.changed_files_count}

## Components (${graph.summary.total_components} Total)
- **Modified in Release**: ${graph.summary.changed_components}
- **Impacted Dependencies**: ${graph.summary.impacted_components}

| Component ID | Type | Technology | Status | Root Path |
|---|---|---|---|---|
${graph.components.map((c) => `| \`${c.id}\` | ${c.type} | ${c.technology} | **${c.change_status.toUpperCase()}** | \`${c.root_path}\` |`).join("\n")}

## Relationships (${graph.summary.total_relationships} Total)
- **Directly Observed**: ${graph.summary.observed_relationships}
- **Inferred / Heuristic**: ${graph.summary.inferred_relationships}

| Source | Target | Relationship Type | Category | Observation | Confidence | Source File |
|---|---|---|---|---|---|---|
${graph.relationships.map((r) => `| \`${r.source}\` | \`${r.target}\` | \`${r.relationship_type}\` | ${r.category} | ${r.observation_type} | ${(r.confidence * 100).toFixed(0)}% | \`${r.source_file}\` |`).join("\n")}

## Diagram Proposals
1. **Component Dependency Map**: ${proposals.dependency_map ? `Generated (${proposals.dependency_map.node_count} nodes, ${proposals.dependency_map.edge_count} edges)` : "Not generated"}
2. **Runtime Ingestion / API Flow**: ${proposals.event_flow?.supported ? `Generated (${proposals.event_flow.node_count} nodes, ${proposals.event_flow.edge_count} edges)` : `Unavailable (${proposals.event_flow?.reason})`}
3. **Release Change Impact Map**: ${proposals.impact_map ? `Generated (${proposals.impact_map.node_count} nodes, ${proposals.impact_map.edge_count} edges)` : "Not generated"}

## Ambiguities & Uncertainty (${graph.ambiguities.length})
${graph.ambiguities.length === 0 ? "No ambiguous bindings detected." : graph.ambiguities.map((a) => `- **${a.source} -> ${a.target}**: ${a.reason} (Candidates: ${a.candidates.join(", ")})`).join("\n")}

## Unsupported Files (${graph.unsupported_files.length})
${graph.unsupported_files.length === 0 ? "No unsupported files encountered." : graph.unsupported_files.map((u) => `- \`${u.path}\`: ${u.reason}`).join("\n")}
${githubSection}
---
*Note: Draft storyboard generated with status \`pending_review\`. Human review is required before approval or video rendering.*
`;
}

export function runMapRelease(rawArgs = process.argv.slice(2)) {
  const args = parseArgs(rawArgs);
  if (args.help) {
    process.stdout.write(USAGE);
    return EXIT.OK;
  }

  if (!args.from) {
    throw usageError("MISSING_ARGUMENT", "Option --from <ref> is required.");
  }
  if (!args.out) {
    throw usageError("MISSING_ARGUMENT", "Option --out <dir> is required.");
  }

  const repoDir = path.resolve(args.repo || ".");
  if (!existsSync(repoDir)) {
    throw dataError("REPO_NOT_FOUND", `Repository directory not found: "${repoDir}".`);
  }

  const source = args.source || "git";
  if (!["git", "github"].includes(source)) {
    throw usageError("INVALID_ARGUMENT", `Option --source must be "git" or "github".`);
  }

  const outDir = path.resolve(args.out);
  const cwd = process.cwd();

  // Path safety: check if outDir is inside repoDir
  const relOut = path.relative(repoDir, outDir);
  if (!args["allow-out-in-repo"] && !relOut.startsWith("..") && !path.isAbsolute(relOut)) {
    throw usageError(
      "SAFETY_VIOLATION",
      `Refusing to write output inside repository directory: "${outDir}". Use --allow-out-in-repo to permit.`
    );
  }

  let format = args.format || "16:9";
  if (args["platform-profile"]) {
    format = "9:16";
  }

  if (!["16:9", "9:16"].includes(format)) {
    throw usageError("INVALID_ARGUMENT", `Option --format must be "16:9" or "9:16".`);
  }

  let shortsConfig = null;
  if (args["platform-profile"] || (format === "9:16" && (args["caption-style"] || args["caption-position"] || args["bgm-track"]))) {
    shortsConfig = {
      platform_profile: args["platform-profile"] || "universal",
      caption_style: args["caption-style"] || "kinetic_pop",
      caption_position: args["caption-position"] || "lower_third",
    };
    if (args["bgm-track"] !== "none") {
      shortsConfig.bgm = {
        track: args["bgm-track"] || "assets/audio/ambient_subtle.wav",
        base_volume: 0.35,
        ducking_threshold: 0.08,
        ducking_ratio: 6.0,
        attack_ms: 50,
        release_ms: 350,
        fade_in_seconds: 0.5,
        fade_out_seconds: 1.5,
        narration_volume: 1.0,
      };
    }
  }

  // 1. Run architecture analysis
  process.stdout.write(`Analyzing repository "${repoDir}" for release range ${args.from}..${args.to || "HEAD"}...\n`);
  const graph = analyzeRepositoryArchitecture({
    repoRoot: repoDir,
    fromRef: args.from,
    toRef: args.to || "HEAD",
  });

  if (source === "github" || args._mockPrs) {
    graph.github = resolveGitHubContext({
      repoRoot: repoDir,
      fromRef: args.from,
      toRef: args.to || "HEAD",
      mockPrs: args._mockPrs || null,
    });
  }

  // 2. Generate diagram proposals
  const proposals = {
    dependency_map: buildComponentDependencyScene(graph, { format, shortsConfig }),
    event_flow: buildEventFlowScene(graph, { format, shortsConfig }),
    impact_map: buildImpactMapScene(graph, { format, shortsConfig }),
  };

  // 3. Build draft storyboard (strict unapproved status)
  const draftStoryboard = buildDraftStoryboard(graph, proposals, { format, shortsConfig });

  // 4. Create output directory and save artifacts
  mkdirSync(outDir, { recursive: true });

  const graphPath = path.join(outDir, "architecture-graph.json");
  const proposalPath = path.join(outDir, "diagram-proposal.json");
  const reportJsonPath = path.join(outDir, "validation-report.json");
  const reportMdPath = path.join(outDir, "validation-report.md");
  const storyboardPath = path.join(outDir, "draft-storyboard.json");

  writeFileSync(graphPath, JSON.stringify(graph, null, 2));
  writeFileSync(proposalPath, JSON.stringify(proposals, null, 2));

  const validationReport = {
    repository: graph.repository,
    summary: graph.summary,
    ambiguities: graph.ambiguities,
    unsupported_files: graph.unsupported_files,
    warnings: graph.warnings,
  };
  writeFileSync(reportJsonPath, JSON.stringify(validationReport, null, 2));
  writeFileSync(reportMdPath, generateValidationReportMarkdown(graph, proposals));
  writeFileSync(storyboardPath, JSON.stringify(draftStoryboard, null, 2));

  process.stdout.write(`Architecture analysis & draft planning complete:
  - Architecture graph:   "${graphPath}"
  - Diagram proposals:    "${proposalPath}"
  - Validation report:    "${reportMdPath}"
  - Draft storyboard:     "${storyboardPath}"

Summary:
  - Components:    ${graph.summary.total_components} (${graph.summary.changed_components} modified, ${graph.summary.impacted_components} impacted)
  - Relationships: ${graph.summary.total_relationships} (${graph.summary.observed_relationships} observed, ${graph.summary.inferred_relationships} inferred)
  - Storyboard:    Status "${draftStoryboard.review_summary.status}", Render ready: ${draftStoryboard.review_summary.render_ready}
  - Blockers:      ${draftStoryboard.review_summary.approval_blockers.length} active blockers (human review required).
`);

  return EXIT.OK;
}

export function main(argv = process.argv.slice(2)) {
  try {
    return runMapRelease(argv);
  } catch (err) {
    process.stderr.write(`Error (${err.code || "INTERNAL"}): ${err.message}\n`);
    return err.exitCode || 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main());
}
