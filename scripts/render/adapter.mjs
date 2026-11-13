#!/usr/bin/env node
// Secure Rendering Adapter: transforms an approved, evidence-backed storyboard
// and genuine evidence manifest into a validated Hyperframes composition and renders
// or stages the video assets.
//
// Safety properties:
//   * Strictly local execution: zero network calls, zero unapproved package downloads.
//   * Strict Readiness Gate: enforces review_summary.status === "approved" and render_ready === true.
//   * Evidence Integrity: verifies existence, readability, and SHA-256 integrity on disk for all media.
//   * Path Traversal Prevention: all staged evidence remains inside output-dir/composition/assets/evidence/.
//   * Fail Closed: any schema violation, approval blocker, or file hash mismatch halts execution before writes.
//   * HTML / Code Injection Resistance: all untrusted text from commits/features is strictly escaped.
//   * Output Directory Safety: refuses unsafe overwrites and requires explicit --allow-out-in-repo if needed.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  REFERENCE_VIEWPORTS,
  SUPPORTED_HIGHLIGHT_TYPES,
  SUPPORTED_LAYOUT_TEMPLATES,
  SUPPORTED_MOTION_TYPES,
  resolveSafeZone,
  resolveScenePresentation,
  validateScenePresentation,
} from "./presentation.mjs";
import {
  measureAudioDuration,
  synthesizeVoiceover,
} from "./narration.mjs";
import {
  estimateSpeechDuration,
} from "../common/timing.mjs";
import {
  validateMotionScene,
  renderMotionSceneSection,
} from "./motion-scene.mjs";
import {
  computeApprovalSignature,
  verifyApprovalSignature,
  deriveApprovalBlockers,
} from "../common/utils.mjs";
import {
  AudioProductionError,
  DEFAULT_SHORTS_BGM_CONFIG,
  normalizeBgmConfig,
  buildSidechainDuckingFiltergraph,
  probeMediaAudio,
  measurePeakVolumeDb,
  compositeVideoWithBgm,
} from "./audio.mjs";

export {
  AudioProductionError,
  DEFAULT_SHORTS_BGM_CONFIG,
  normalizeBgmConfig,
  buildSidechainDuckingFiltergraph,
  probeMediaAudio,
  measurePeakVolumeDb,
  compositeVideoWithBgm,
};


export const TOOL_NAME = "rendering-adapter";
export const TOOL_VERSION = "0.1.0";

export {
  EXIT,
  AdapterError,
  gateError,
  usageError,
  renderError,
  escapeHtml,
  escapeMarkdown,
  computeSha256,
  loadJson,
  validateReadinessGate,
} from "./gate.mjs";

export { renderAndValidateVideo } from "./video.mjs";

import {
  EXIT,
  AdapterError,
  gateError,
  usageError,
  renderError,
  escapeHtml,
  escapeMarkdown,
  computeSha256,
  loadJson,
  validateReadinessGate,
} from "./gate.mjs";

import { renderAndValidateVideo } from "./video.mjs";

export const USAGE = `Usage: node scripts/render/adapter.mjs [options]

Options:
  --storyboard <file>           Path to approved storyboard.json (required).
  --evidence-manifest <file>    Path to evidence-manifest.json (required).
  --evidence-dir <dir>          Override evidence root directory (optional).
  --output-dir <dir>            Target rendering output directory (required).
  --voice <voice>               Neural voice name (e.g. af_heart, am_adam) for storyboard voiceover.
  --narration-dir <dir>         Directory containing scene audio files (scene-1.wav, etc.) (optional).
  --timing-policy <policy>      Timing policy: warn (default) or strict.
  --no-audio                    Render video without audio (silent).
  --force-voiceover             Regenerate voiceover audio even if cues already exist.
  --speed <float>               Voiceover speech speed multiplier [0.8, 1.3] (default: 1.05).
  --tts-engine <auto|kokoro|sapi> TTS engine preference (default: auto).
  --skip-render                 Stage composition and run validation without rendering video.
  --quality <draft|high>        Rendering quality (default: draft).
  --cache-dir <dir>             Directory for render caching (default: ~/.shipshow/cache).
  --no-cache                    Disable render caching.
  --export-gif                  Export animated GIF (shipshow.gif).
  --export-webm                 Export WebM video (shipshow.webm).
  --authorized-keys <path>      Path to authorized_keys file (enforces Ed25519 & authorized reviewers).
  --require-reviewer <id>       Require specific reviewer identity (enforces Ed25519).
  --allow-out-in-repo           Permit output-dir inside the current working tree.
  --force-overwrite             Permit writing to an existing empty or safe output directory.
  --help                        Show this help message.

Exit codes: 0 ok, 1 internal error, 2 invalid arguments, 3 readiness gate failed, 4 render failed.
`;

const VALUE_OPTIONS = new Set([
  "storyboard",
  "evidence-manifest",
  "evidence-dir",
  "output-dir",
  "quality",
  "narration-dir",
  "voice",
  "tts-engine",
  "speed",
  "timing-policy",
  "authorized-keys",
  "require-reviewer",
  "cache-dir",
]);
const FLAG_OPTIONS = new Set([
  "skip-render",
  "allow-out-in-repo",
  "force-overwrite",
  "help",
  "no-audio",
  "force-voiceover",
  "no-cache",
  "export-gif",
  "export-webm",
]);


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
    if (VALUE_OPTIONS.has(name)) {
      if (name in raw) throw usageError("INVALID_ARGUMENT", `Option --${name} given more than once.`);
      let val;
      if (eq !== -1) {
        val = arg.slice(eq + 1);
      } else {
        if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
          throw usageError("INVALID_ARGUMENT", `Option --${name} requires a value.`);
        }
        val = argv[++i];
      }
      if (val === "") throw usageError("INVALID_ARGUMENT", `Option --${name} cannot be empty.`);
      raw[name] = val;
      continue;
    }
    throw usageError("INVALID_ARGUMENT", `Unknown option "--${name}".`);
  }
  return raw;
}

export {
  stageComposition,
  generateShipShowPlanMarkdown,
  generateBragPlanMarkdown,
  generateCompositionBriefMarkdown,
} from "./stage.mjs";

import {
  stageComposition,
  generateShipShowPlanMarkdown,
  generateBragPlanMarkdown,
  generateCompositionBriefMarkdown,
} from "./stage.mjs";

export {
  generateHyperframesIndexHtml,
  buildSceneCaptionElements,
} from "./templates/index.mjs";

import {
  generateHyperframesIndexHtml,
  buildSceneCaptionElements,
} from "./templates/index.mjs";

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return EXIT.OK;
  }

  if (!args.storyboard) throw usageError("MISSING_ARGUMENT", "Option --storyboard is required.");
  if (!args["evidence-manifest"]) throw usageError("MISSING_ARGUMENT", "Option --evidence-manifest is required.");
  if (!args["output-dir"]) throw usageError("MISSING_ARGUMENT", "Option --output-dir is required.");

  const storyboardPath = path.resolve(args.storyboard);
  const manifestPath = path.resolve(args["evidence-manifest"]);
  const outputDir = path.resolve(args["output-dir"]);

  // Safety checks on output directory
  const cwd = process.cwd();
  const relOut = path.relative(cwd, outputDir);
  if (!args["allow-out-in-repo"] && !relOut.startsWith("..") && !path.isAbsolute(relOut)) {
    throw usageError("SAFETY_VIOLATION", `Refusing to write output inside current directory: "${outputDir}". Use --allow-out-in-repo to override.`);
  }

  // Overwrite safety
  if (existsSync(outputDir)) {
    const files = readdirSync(outputDir);
    if (files.length > 0 && !args["force-overwrite"]) {
      throw usageError("OUTPUT_DIR_EXISTS", `Output directory "${outputDir}" is not empty. Use --force-overwrite to allow staging into existing folder.`);
    }
  }

  // Timing Policy validation
  const timingPolicy = args["timing-policy"] || "warn";
  if (timingPolicy === "expand") {
    throw gateError(
      "TIMING_POLICY_DISALLOWED",
      "Rendering cannot modify an approved storyboard (--timing-policy expand is only valid during planning). Re-plan and approve the storyboard with --timing-policy expand before rendering."
    );
  }
  if (timingPolicy !== "warn" && timingPolicy !== "strict") {
    throw usageError("INVALID_ARGUMENT", `Option --timing-policy must be "warn" or "strict".`);
  }

  // Gate A: Readiness & Integrity Gate
  const storyboard = loadJson(storyboardPath, "Storyboard");
  const evidenceManifest = loadJson(manifestPath, "Evidence manifest");
  const explicitEvidenceDir = args["evidence-dir"] ? path.resolve(args["evidence-dir"]) : null;
  const authorizedKeysPath = args["authorized-keys"] ? path.resolve(args["authorized-keys"]) : null;
  const requireReviewer = args["require-reviewer"] || null;

  const { verifiedEvidenceMap } = validateReadinessGate({
    storyboard,
    evidenceManifest,
    storyboardPath,
    manifestPath,
    explicitEvidenceDir,
    authorizedKeysPath,
    requireReviewer,
  });


  let narrationDir = null;
  if (args["no-audio"]) {
    process.stdout.write("Silent rendering requested (--no-audio).\n");
  } else if (args["narration-dir"]) {
    narrationDir = path.resolve(args["narration-dir"]);
    if (args["force-voiceover"] || args.voice) {
      synthesizeVoiceover({
        storyboardPath,
        storyboard,
        outputDir: narrationDir,
        voice: args.voice || "af_heart",
        engine: args["tts-engine"] || "auto",
        speed: args.speed ? parseFloat(args.speed) : 1.05,
        timingPolicy,
        force: args["force-voiceover"] || false,
      });
    }
  } else if (args.voice) {
    narrationDir = path.join(outputDir, "narration");
    synthesizeVoiceover({
      storyboardPath,
      storyboard,
      outputDir: narrationDir,
      voice: args.voice,
      engine: args["tts-engine"] || "auto",
      speed: args.speed ? parseFloat(args.speed) : 1.05,
      timingPolicy,
      force: args["force-voiceover"] || false,
    });
  }

  // Gate B: Composition Staging
  const stagingResult = stageComposition({
    storyboard,
    verifiedEvidenceMap,
    outputDir,
    narrationDir,
    timingPolicy,
  });


  process.stdout.write(`Composition successfully staged to "${outputDir}".\n`);
  process.stdout.write(`- Assets staged: ${stagingResult.stagedAssetMap.size}\n`);
  if (stagingResult.stagedAudioMap?.size > 0) {
    process.stdout.write(`- Narration audio staged: ${stagingResult.stagedAudioMap.size} scenes\n`);
  }
  process.stdout.write(`- Scenes: ${storyboard.scenes.length}\n`);

  if (args["skip-render"]) {
    process.stdout.write(`--skip-render specified. Halting before video rendering.\n`);
    return EXIT.OK;
  }

  // Gate C: Rendering & Validation
  const quality = args.quality || "draft";
  const durationExpected = storyboard.metadata?.estimated_duration_seconds || 20;

  process.stdout.write(`Rendering video (${quality} quality)...\n`);
  const renderResult = renderAndValidateVideo({
    compDir: stagingResult.compDir,
    outputDir,
    quality,
    durationExpected,
    storyboard,
    cacheDir: args["cache-dir"] || null,
    useCache: !args["no-cache"],
    exportGif: !!args["export-gif"],
    exportWebm: !!args["export-webm"],
  });

  process.stdout.write(`Render complete: "${renderResult.videoOutput}" (${renderResult.sizeBytes} bytes).\n`);
  return EXIT.OK;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const code = main();
    process.exit(code);
  } catch (err) {
    if (err instanceof AdapterError) {
      process.stderr.write(`Error (${err.code}): ${err.message}\n`);
      process.exit(err.exitCode);
    }
    process.stderr.write(`Internal Error: ${err.stack || err.message}\n`);
    process.exit(EXIT.INTERNAL);
  }
}
