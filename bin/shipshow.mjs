#!/usr/bin/env node
// bin/shipshow.mjs
// Unified CLI entry point for ShipShow.
//
// Commands:
//   doctor    Check environment dependencies (Node, Git, FFmpeg, Hyperframes, TTS)
//   analyze   Analyze local Git repository commits and extract candidate features
//   ingest    Catalogue and hash genuine application evidence (screenshots & recordings)
//   plan      Combine release analysis and evidence manifest into a reviewable storyboard
//   approve   Validate and set approved status on a reviewable storyboard
//   render    Stage composition and render marketing video using Hyperframes
//   help      Show documentation

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { main as runDoctor } from "../scripts/doctor.mjs";
import { main as runAnalyze } from "../scripts/release/analyze.mjs";
import { main as runIngest } from "../scripts/evidence/ingest.mjs";
import { main as runCapture } from "../scripts/evidence/capture.mjs";
import { main as runPlan } from "../scripts/storyboard/plan.mjs";
import { main as runVoiceover } from "../scripts/render/narration.mjs";
import { main as runRender } from "../scripts/render/adapter.mjs";
import { main as runMapRelease } from "../scripts/repo/map-release.mjs";
import { main as runReview } from "../scripts/review/server.mjs";
import {
  computeApprovalSignature,
  deriveApprovalBlockers,
  resolveReviewerId,
  resolveSigningKeyPair,
  rotateSigningKey,
  verifyApprovalSignature,
} from "../scripts/common/utils.mjs";

export const VERSION = "0.1.0";

export const COMMANDS = Object.freeze({
  DOCTOR: "doctor",
  ANALYZE: "analyze",
  CAPTURE: "capture",
  INGEST: "ingest",
  PLAN: "plan",
  APPROVE: "approve",
  REVIEW: "review",
  RESEAL: "reseal",
  ROTATE_KEY: "rotate-key",
  VOICEOVER: "voiceover",
  RENDER: "render",
  MAP_RELEASE: "map-release",
  HELP: "help",
  VERSION: "version",
});

export const USAGE = `ShipShow: Evidence-Backed Release Marketing Videos (v${VERSION})

Usage: shipshow <command> [options]

Core Commands:
  doctor       Check local dependencies and environment readiness
  analyze      Analyze Git repository commits between refs
  capture      Capture automated screenshots/recordings of web application routes
  ingest       Catalogue and verify genuine product evidence files
  plan         Generate a structured, evidence-grounded storyboard (--timing-policy warn|expand|strict)
  approve      Approve a clean storyboard for rendering
  review       Launch local visual review UI to inspect and approve storyboard
  reseal       Re-seal an approved storyboard with asymmetric Ed25519 signature
  rotate-key   Rotate local approval signing key and backup existing key
  voiceover    Generate neural or SAPI narration audio from storyboard (--timing-policy warn|strict)
  render       Stage composition and render MP4 marketing video (--timing-policy warn|strict)
  map-release  Analyze repository architecture and propose candidate diagrams (--from <ref> --out <dir>)

General Options:
  --help, -h       Show help for ShipShow or a specific command
  --version, -v    Show version information

Run "shipshow <command> --help" for detailed options on any command.
`;


/**
 * Normalizes CLI aliases across subcommands (e.g. --manifest -> --evidence-manifest).
 */
export function normalizeSubcommandArgs(cmd, rawArgs) {
  const args = [...rawArgs];

  if (cmd === COMMANDS.RENDER || cmd === COMMANDS.VOICEOVER) {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--manifest") {
        args[i] = "--evidence-manifest";
      } else if (args[i].startsWith("--manifest=")) {
        args[i] = "--evidence-manifest=" + args[i].slice(11);
      } else if (args[i] === "--out") {
        args[i] = "--output-dir";
      } else if (args[i].startsWith("--out=")) {
        args[i] = "--output-dir=" + args[i].slice(6);
      }
    }
  } else if (cmd === COMMANDS.PLAN) {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--evidence-manifest") {
        args[i] = "--evidence";
      } else if (args[i].startsWith("--evidence-manifest=")) {
        args[i] = "--evidence=" + args[i].slice(20);
      }
    }
  } else if (cmd === COMMANDS.INGEST) {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--evidence-dir" || args[i] === "--evidence") {
        args[i] = "--dir";
      } else if (args[i].startsWith("--evidence-dir=")) {
        args[i] = "--dir=" + args[i].slice(15);
      } else if (args[i].startsWith("--evidence=")) {
        args[i] = "--dir=" + args[i].slice(11);
      }
    }
  }

  return args;
}

export function routeCommand(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    process.stdout.write(USAGE);
    return 0;
  }

  if (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "version") {
    process.stdout.write(`shipshow v${VERSION}\n`);
    return 0;
  }

  const [cmd, ...subArgs] = argv;

  switch (cmd) {
    case COMMANDS.DOCTOR:
      return runDoctor(subArgs);

    case COMMANDS.ANALYZE:
      return runAnalyze(normalizeSubcommandArgs(cmd, subArgs));

    case COMMANDS.CAPTURE:
      return runCapture(subArgs);

    case COMMANDS.INGEST:
      return runIngest(normalizeSubcommandArgs(cmd, subArgs));

    case COMMANDS.PLAN:
      return runPlan(normalizeSubcommandArgs(cmd, subArgs));

    case COMMANDS.APPROVE: {
      // Convenience wrapper: "shipshow approve <storyboard.json>"
      // Invokes plan.mjs with --approve
      if (subArgs.length === 0 || subArgs.includes("--help") || subArgs.includes("-h")) {
        process.stdout.write(`Usage: shipshow approve <storyboard.json> [options]

Options:
  --reviewer <id>      Reviewer identity (e.g. name or email) for Ed25519 signing
  --key-dir <dir>      Directory containing signing keys (default: ~/.shipshow)
  --allow-out-in-repo  Permit updating storyboard in working tree.
  --help, -h           Show this help message.
`);
        return subArgs.includes("--help") || subArgs.includes("-h") ? 0 : 2;
      }
      let reviewer = null;
      let keyDir = null;
      let allowOutInRepo = false;
      const positional = [];
      for (let i = 0; i < subArgs.length; i++) {
        const arg = subArgs[i];
        if (arg === "--allow-out-in-repo") {
          allowOutInRepo = true;
        } else if (arg === "--reviewer" && subArgs[i + 1]) {
          reviewer = subArgs[++i];
        } else if (arg.startsWith("--reviewer=")) {
          reviewer = arg.slice(11);
        } else if (arg === "--key-dir" && subArgs[i + 1]) {
          keyDir = subArgs[++i];
        } else if (arg.startsWith("--key-dir=")) {
          keyDir = arg.slice(10);
        } else if (!arg.startsWith("--")) {
          positional.push(arg);
        }
      }
      const storyboardFile = positional[0];
      if (!storyboardFile) {
        process.stderr.write(`Error: Missing path to storyboard.json\n`);
        return 2;
      }
      if (!existsSync(storyboardFile)) {
        process.stderr.write(`Error: Storyboard file not found: "${storyboardFile}"\n`);
        return 3;
      }

      // Read storyboard to validate and approve
      let sb;
      try {
        sb = JSON.parse(readFileSync(storyboardFile, "utf8"));
      } catch (e) {
        process.stderr.write(`Error: Failed to parse storyboard JSON: ${e.message}\n`);
        return 3;
      }

      // If the file is already a planned storyboard with scenes, validate and approve it in-place
      if (Array.isArray(sb.scenes) && sb.scenes.length > 0) {
        const baseDir = path.dirname(path.resolve(storyboardFile));
        const derivedBlockers = deriveApprovalBlockers(sb, { baseDir });
        const explicitBlockers = (sb.review_summary?.approval_blockers || []).filter(
          (b) => !b.toLowerCase().includes("require human review")
        );
        const allBlockers = [...new Set([...derivedBlockers, ...explicitBlockers])];

        if (allBlockers.length > 0) {
          const summaryList = allBlockers.map((b) => `- ${b.message || b}`).join("\n");
          process.stderr.write(`Error (APPROVAL_BLOCKED): Cannot approve storyboard with unresolved blockers:\n${summaryList}\n`);
          return 3;
        }

        if (!allowOutInRepo) {
          const cwd = process.cwd();
          const rel = path.relative(cwd, path.resolve(storyboardFile));
          if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
            process.stderr.write(`Error (SAFETY_VIOLATION): Refusing to modify file inside working tree: "${storyboardFile}". Use --allow-out-in-repo to override.\n`);
            return 2;
          }
        }

        sb.review_summary = sb.review_summary || {};
        sb.review_summary.status = "approved";
        sb.review_summary.render_ready = true;
        sb.review_summary.approval_blockers = [];
        sb.review_summary.reviewed_at = new Date().toISOString();
        for (const sc of sb.scenes) {
          sc.scene_review_status = "approved";
        }
        if (reviewer) {
          const keyPair = resolveSigningKeyPair({ keyDir, autoGenerate: true });
          const reviewerId = resolveReviewerId({ reviewer });
          sb.review_summary.seal_version = "v2-ed25519";
          sb.review_summary.reviewer = reviewerId;
          sb.review_summary.key_fingerprint = keyPair.fingerprint;
          sb.review_summary.public_key = keyPair.publicKeyPem;
          sb.review_summary.approval_signature = computeApprovalSignature(sb, {
            sealVersion: "v2-ed25519",
            keyDir,
            reviewer: reviewerId,
          });
        } else {
          sb.review_summary.approval_signature = computeApprovalSignature(sb, { keyDir });
        }

        writeFileSync(storyboardFile, JSON.stringify(sb, null, 2) + "\n", "utf8");
        process.stdout.write(`✔ Storyboard successfully approved for rendering: "${storyboardFile}"\n`);
        return 0;
      }

      const releaseRef = sb.metadata?.sources?.release_analysis || "release-analysis.json";
      const evidenceRef = sb.metadata?.sources?.evidence_manifest || "evidence-manifest.json";

      const dir = path.dirname(storyboardFile);
      const relPath = path.isAbsolute(releaseRef) ? releaseRef : path.resolve(dir, releaseRef);
      const evPath = path.isAbsolute(evidenceRef) ? evidenceRef : path.resolve(dir, evidenceRef);

      const planArgs = [
        "--release", relPath,
        "--evidence", evPath,
        "--out", storyboardFile,
        "--approve",
        ...subArgs.filter((a) => a !== storyboardFile),
      ];

      return runPlan(planArgs);
    }

    case COMMANDS.REVIEW:
      return runReview(subArgs);

    case COMMANDS.RESEAL: {
      if (subArgs.length === 0 || subArgs.includes("--help") || subArgs.includes("-h")) {
        process.stdout.write(`Usage: shipshow reseal <storyboard.json> [options]

Re-seal an existing approved storyboard with an asymmetric Ed25519 signature.

Options:
  --reviewer <id>      Reviewer identity (e.g. name or email)
  --key-dir <dir>      Directory containing signing keys (default: ~/.shipshow)
  --allow-out-in-repo  Permit updating storyboard inside working tree
  --help, -h           Show this help message
`);
        return subArgs.includes("--help") || subArgs.includes("-h") ? 0 : 2;
      }
      let reviewer = null;
      let keyDir = null;
      let allowOutInRepo = false;
      const positional = [];
      for (let i = 0; i < subArgs.length; i++) {
        const arg = subArgs[i];
        if (arg === "--allow-out-in-repo") {
          allowOutInRepo = true;
        } else if (arg === "--reviewer" && subArgs[i + 1]) {
          reviewer = subArgs[++i];
        } else if (arg.startsWith("--reviewer=")) {
          reviewer = arg.slice(11);
        } else if (arg === "--key-dir" && subArgs[i + 1]) {
          keyDir = subArgs[++i];
        } else if (arg.startsWith("--key-dir=")) {
          keyDir = arg.slice(10);
        } else if (!arg.startsWith("--")) {
          positional.push(arg);
        }
      }
      const storyboardFile = positional[0];
      if (!storyboardFile) {
        process.stderr.write(`Error: Missing path to storyboard.json\n`);
        return 2;
      }
      if (!existsSync(storyboardFile)) {
        process.stderr.write(`Error: Storyboard file not found: "${storyboardFile}"\n`);
        return 3;
      }

      let sb;
      try {
        sb = JSON.parse(readFileSync(storyboardFile, "utf8"));
      } catch (e) {
        process.stderr.write(`Error: Failed to parse storyboard JSON: ${e.message}\n`);
        return 3;
      }

      if (!sb.review_summary || sb.review_summary.status !== "approved") {
        process.stderr.write(`Error (NOT_APPROVED): Only approved storyboards can be re-sealed.\n`);
        return 3;
      }

      try {
        if (!verifyApprovalSignature(sb, { keyDir })) {
          process.stderr.write(`Error (TAMPERED_APPROVAL): Current storyboard approval seal is invalid or tampered.\n`);
          return 3;
        }
      } catch (err) {
        process.stderr.write(`Error (${err.code || "SEAL_VERIFICATION_FAILED"}): ${err.message}\n`);
        return 3;
      }

      const baseDir = path.dirname(path.resolve(storyboardFile));
      const derivedBlockers = deriveApprovalBlockers(sb, { baseDir });
      const explicitBlockers = (sb.review_summary?.approval_blockers || []).filter(
        (b) => !b.toLowerCase().includes("require human review")
      );
      const allBlockers = [...new Set([...derivedBlockers, ...explicitBlockers])];
      if (allBlockers.length > 0) {
        const summaryList = allBlockers.map((b) => `- ${b.message || b}`).join("\n");
        process.stderr.write(`Error (APPROVAL_BLOCKED): Cannot re-seal storyboard with unresolved blockers:\n${summaryList}\n`);
        return 3;
      }

      if (!allowOutInRepo) {
        const cwd = process.cwd();
        const rel = path.relative(cwd, path.resolve(storyboardFile));
        if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
          process.stderr.write(`Error (SAFETY_VIOLATION): Refusing to modify file inside working tree: "${storyboardFile}". Use --allow-out-in-repo to override.\n`);
          return 2;
        }
      }

      let keyPair;
      try {
        keyPair = resolveSigningKeyPair({ keyDir, autoGenerate: true });
      } catch (err) {
        process.stderr.write(`Error (${err.code || "KEY_RESOLUTION_FAILED"}): ${err.message}\n`);
        return 3;
      }

      const reviewerId = resolveReviewerId({ reviewer });

      sb.review_summary = sb.review_summary || {};
      sb.review_summary.seal_version = "v2-ed25519";
      sb.review_summary.reviewer = reviewerId;
      sb.review_summary.key_fingerprint = keyPair.fingerprint;
      sb.review_summary.public_key = keyPair.publicKeyPem;
      sb.review_summary.reviewed_at = new Date().toISOString();
      sb.review_summary.approval_signature = computeApprovalSignature(sb, {
        sealVersion: "v2-ed25519",
        keyDir,
        reviewer: reviewerId,
      });

      writeFileSync(storyboardFile, JSON.stringify(sb, null, 2) + "\n", "utf8");
      process.stdout.write(`✔ Storyboard successfully re-sealed with Ed25519: "${storyboardFile}"\n`);
      process.stdout.write(`  Reviewer: ${reviewerId}\n`);
      process.stdout.write(`  Key Fingerprint: ${keyPair.fingerprint}\n`);
      return 0;
    }

    case COMMANDS.ROTATE_KEY: {
      if (subArgs.includes("--help") || subArgs.includes("-h")) {
        process.stdout.write(`Usage: shipshow rotate-key [options]

Rotate the local cryptographic signing key used to approve storyboards.
Backs up the existing key to signing.key.prev before generating a fresh 256-bit key.
Note: Rotating the signing key invalidates previously approved storyboards until reapproved.

Options:
  --key-dir <path>   Directory containing signing.key (default: ~/.shipshow)
  --help, -h         Show this help message
`);
        return 0;
      }
      let keyDir = null;
      for (let i = 0; i < subArgs.length; i++) {
        if (subArgs[i] === "--key-dir" && subArgs[i + 1]) {
          keyDir = subArgs[i + 1];
          i++;
        } else if (subArgs[i].startsWith("--key-dir=")) {
          keyDir = subArgs[i].slice(10);
        }
      }
      try {
        const result = rotateSigningKey({ keyDir });
        process.stdout.write(`✔ Successfully rotated signing key in ${result.keyDir}\n`);
        if (result.backupFile) {
          process.stdout.write(`  Previous key backed up to: ${result.backupFile} (${result.oldKeyMasked})\n`);
        }
        process.stdout.write(`  New key initialized: ${result.newKeyMasked}\n`);
        return 0;
      } catch (err) {
        process.stderr.write(`Error (${err.code || "KEY_ROTATION_FAILED"}): ${err.message}\n`);
        return 3;
      }
    }

    case COMMANDS.VOICEOVER:
      return runVoiceover(normalizeSubcommandArgs(cmd, subArgs));

    case COMMANDS.RENDER:
      return runRender(normalizeSubcommandArgs(cmd, subArgs));

    case COMMANDS.MAP_RELEASE:
      return runMapRelease(subArgs);

    default:
      process.stderr.write(`Error: Unknown command "${cmd}".\n\nRun "shipshow --help" for available commands.\n`);
      return 2;
  }
}

export function main(argv = process.argv.slice(2)) {
  try {
    return routeCommand(argv);
  } catch (err) {
    process.stderr.write(`Error (${err.code || "INTERNAL"}): ${err.message}\n`);
    return err.exitCode || 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  Promise.resolve(main())
    .then((exitCode) => {
      process.exit(typeof exitCode === "number" ? exitCode : 0);
    })
    .catch((err) => {
      process.stderr.write(`Error: ${err.stack || err.message}\n`);
      process.exit(1);
    });
}
