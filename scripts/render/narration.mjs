// scripts/render/narration.mjs
// Storyboard-driven local voiceover synthesis coordinator for ShipShow.
// Bridges approved storyboards to local Kokoro neural TTS (or Windows SAPI fallback).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { verifyApprovalSignature } from "../common/utils.mjs";
import {
  countSyllables,
  segmentWordIndices,
  alignSpeechApproximateSyllable,
  alignSpeech,
  generateSpeechCuesForStoryboard,
} from "./alignment.mjs";

export {
  countSyllables,
  segmentWordIndices,
  alignSpeechApproximateSyllable,
  alignSpeech,
  generateSpeechCuesForStoryboard,
};

export class NarrationError extends Error {
  constructor(code, message, exitCode = 3) {
    super(message);
    this.name = "NarrationError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = path.resolve(SCRIPT_DIR, "../..");


export function extractStoryboardNarration(storyboard) {
  if (!storyboard || typeof storyboard !== "object") {
    throw new NarrationError("INVALID_STORYBOARD", "Storyboard must be a valid JSON object.");
  }

  const scenes = storyboard.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new NarrationError("EMPTY_SCENES", "Storyboard contains no scenes to synthesize voiceover for.");
  }

  const cues = [];
  for (const scene of scenes) {
    if (!scene.id || typeof scene.id !== "string") {
      throw new NarrationError("INVALID_SCENE", "Scene missing valid id.");
    }

    const cp = scene.creative_proposal;
    if (!cp || typeof cp !== "object") {
      throw new NarrationError(
        "MISSING_CREATIVE_PROPOSAL",
        `Scene "${scene.id}" is missing creative_proposal object.`
      );
    }

    const text = cp.voiceover_suggestion;
    if (text === undefined || text === null || typeof text !== "string" || text.trim().length === 0) {
      throw new NarrationError(
        "MISSING_VOICEOVER",
        `Scene "${scene.id}" is missing required voiceover text in creative_proposal.voiceover_suggestion. ` +
        `Actionable: Provide voiceover text in the storyboard or use --no-audio for silent rendering.`
      );
    }

    const dur = typeof scene.suggested_duration_seconds === "number" && scene.suggested_duration_seconds > 0
      ? scene.suggested_duration_seconds
      : 5.0;

    cues.push({
      sceneId: scene.id,
      text: text.trim(),
      sceneDuration: dur,
      fileName: `${scene.id}.wav`,
    });
  }

  return cues;
}

export function checkExistingNarrationCues(outputDir, cues, runner = spawnSync) {
  if (!existsSync(outputDir)) {
    return { allExist: false, cues: new Map() };
  }

  const result = new Map();
  let allExist = true;

  for (const cue of cues) {
    const audioPath = path.join(outputDir, cue.fileName);
    if (!existsSync(audioPath)) {
      allExist = false;
      break;
    }
    const stat = statSync(audioPath);
    if (stat.size < 100) {
      allExist = false;
      break;
    }

    const dur = measureAudioDuration(audioPath, runner);
    result.set(cue.sceneId, {
      sceneId: cue.sceneId,
      filePath: audioPath,
      duration: dur,
      fits: dur > 0 ? dur <= cue.sceneDuration : true,
    });
  }

  return { allExist, cues: result };
}

export function measureAudioDuration(filePath, runner = spawnSync) {
  try {
    const res = runner("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "json",
      filePath,
    ], { encoding: "utf8", windowsHide: true });

    if (res.status === 0 && res.stdout) {
      const data = JSON.parse(res.stdout);
      const dur = parseFloat(data.format?.duration);
      if (!isNaN(dur) && dur > 0) {
        return Math.round(dur * 1000) / 1000;
      }
    }
  } catch {}
  return 0;
}

export function getAvailableTtsEngine(projectRoot = DEFAULT_PROJECT_ROOT, runner = spawnSync) {
  const modelFile = path.join(projectRoot, "models", "kokoro", "kokoro-v1.0.onnx");
  const voicesFile = path.join(projectRoot, "models", "kokoro", "voices-v1.0.bin");
  const hasWeights = existsSync(modelFile) && existsSync(voicesFile);

  const isWin = process.platform === "win32";
  const venvPython = isWin
    ? path.join(projectRoot, ".venv_tts", "Scripts", "python.exe")
    : path.join(projectRoot, ".venv_tts", "bin", "python");

  if (hasWeights && existsSync(venvPython)) {
    try {
      const res = runner(venvPython, ["-c", "import kokoro_onnx, soundfile; print('ok')"], {
        encoding: "utf8",
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout.includes("ok")) {
        return {
          engine: "kokoro",
          pythonPath: venvPython,
          scriptPath: path.resolve(projectRoot, "scripts/render/synthesize_neural_narration.py"),
          modelPath: modelFile,
          voicesPath: voicesFile,
        };
      }
    } catch {}
  }

  if (isWin) {
    const psScript = path.resolve(projectRoot, "scripts/render/synthesize_narration.ps1");
    if (existsSync(psScript)) {
      return {
        engine: "sapi",
        scriptPath: psScript,
      };
    }
  }

  return {
    engine: null,
    reason: "Neither Kokoro neural TTS nor Windows SAPI speech is available.",
  };
}

export function validateNarrationTiming(cues, warningsOut = [], policy = "warn") {
  for (const cue of cues) {
    if (cue.duration && cue.sceneDuration) {
      const safeWindow = Math.max(0.5, cue.sceneDuration - 0.2);
      if (cue.duration > safeWindow) {
        if (policy === "strict") {
          throw new NarrationError(
            "TIMING_CONFLICT",
            `Scene "${cue.sceneId}" narration duration (${cue.duration.toFixed(2)}s) exceeds safe scene window (${safeWindow.toFixed(2)}s) under strict timing policy. Re-plan storyboard with --timing-policy expand or lengthen scene.`
          );
        }
        const msg = `Warning (DURATION_EXCEEDED): Scene "${cue.sceneId}" narration duration (${cue.duration.toFixed(2)}s) exceeds suggested scene duration (${cue.sceneDuration.toFixed(2)}s). Narration will be bounded to the scene window to prevent overlap.`;
        warningsOut.push(msg);
        process.stderr.write(`${msg}\n`);
      }
    }
  }
}

export function synthesizeVoiceover({
  storyboardPath,
  storyboard,
  outputDir,
  voice = "af_heart",
  engine = "auto",
  speed = 1.05,
  force = false,
  timingPolicy = "warn",
  projectRoot = DEFAULT_PROJECT_ROOT,
  runner = spawnSync,
}) {
  if (!outputDir) {
    throw new NarrationError("MISSING_OUTPUT_DIR", "Option --output-dir is required.");
  }

  // Parse storyboard if only path provided
  let sb = storyboard;
  if (!sb) {
    if (!storyboardPath || !existsSync(storyboardPath)) {
      throw new NarrationError("STORYBOARD_NOT_FOUND", `Storyboard file not found: "${storyboardPath}".`);
    }
    try {
      sb = JSON.parse(readFileSync(storyboardPath, "utf8"));
    } catch (e) {
      throw new NarrationError("INVALID_STORYBOARD_JSON", `Failed to parse storyboard JSON: ${e.message}`);
    }
  }

  // 1. Extract & validate cues from storyboard
  const cues = extractStoryboardNarration(sb);

  // 2. Check cache if not forcing regeneration
  if (!force) {
    const cache = checkExistingNarrationCues(outputDir, cues, runner);
    if (cache.allExist) {
      process.stdout.write(`Narration cues already exist in "${outputDir}". Reusing existing audio (use --force-voiceover to regenerate).\n`);
      const cueList = Array.from(cache.cues.values());
      const warnings = [];
      validateNarrationTiming(cueList, warnings, timingPolicy);
      const audioMap = new Map(cueList.map((c) => [c.sceneId, c]));
      const speechManifest = generateSpeechCuesForStoryboard(sb, audioMap, { outputDir });
      return {
        outputDir,
        reused: true,
        cues: cueList,
        speechCues: speechManifest,
        warnings,
      };
    }
  }

  // 3. Resolve TTS engine
  const available = getAvailableTtsEngine(projectRoot, runner);
  let resolvedEngine = engine;
  if (resolvedEngine === "auto") {
    resolvedEngine = available.engine;
  }

  if (!resolvedEngine || (resolvedEngine === "kokoro" && available.engine !== "kokoro")) {
    if (resolvedEngine === "kokoro") {
      throw new NarrationError(
        "TTS_UNAVAILABLE",
        "Kokoro neural TTS environment or model weights are not installed. " +
        "Actionable: Install via .venv_tts, download Kokoro models, or use --no-audio for silent rendering."
      );
    }
    if (resolvedEngine === "sapi" && available.engine !== "sapi") {
      throw new NarrationError(
        "TTS_UNAVAILABLE",
        "Windows SAPI speech synthesizer is only available on Windows platforms."
      );
    }
    throw new NarrationError(
      "TTS_UNAVAILABLE",
      `${available.reason || "No local TTS engine available."} Actionable: Render with --no-audio for silent rendering.`
    );
  }

  // 4. Invoke Synthesis
  process.stdout.write(`Synthesizing voiceover cues using ${resolvedEngine} engine (voice: "${voice}", speed: ${speed})...\n`);

  if (resolvedEngine === "kokoro") {
    const pyArgs = [
      available.scriptPath,
      "--storyboard", path.resolve(storyboardPath),
      "--output-dir", path.resolve(outputDir),
      "--voice", voice,
      "--speed", String(speed),
      "--model", available.modelPath,
      "--voices", available.voicesPath,
    ];

    const res = runner(available.pythonPath, pyArgs, {
      encoding: "utf8",
      windowsHide: true,
    });

    if (res.status !== 0) {
      throw new NarrationError(
        "SYNTHESIS_FAILED",
        `Kokoro neural TTS synthesis failed (exit ${res.status}):\n${res.stderr || res.stdout}`
      );
    }
    if (res.stdout) process.stdout.write(res.stdout);
  } else if (resolvedEngine === "sapi") {
    const isWin = process.platform === "win32";
    const psCmd = isWin ? "powershell.exe" : "pwsh";
    const sapiScript = path.resolve(projectRoot, "scripts/render/synthesize_narration.ps1");
    const psArgs = [
      "-NoProfile",
      "-ExecutionPolicy", "Bypass",
      "-File", sapiScript,
      "-Storyboard", path.resolve(storyboardPath),
      "-OutputDir", path.resolve(outputDir),
    ];

    const res = runner(psCmd, psArgs, {
      encoding: "utf8",
      windowsHide: true,
    });

    if (res.status !== 0) {
      throw new NarrationError(
        "SYNTHESIS_FAILED",
        `SAPI speech synthesis failed (exit ${res.status}):\n${res.stderr || res.stdout}`
      );
    }
    if (res.stdout) process.stdout.write(res.stdout);
  }

  // 5. Measure resulting audio cues & validate timing
  const measuredCues = [];
  const warnings = [];

  for (const cue of cues) {
    const filePath = path.join(outputDir, cue.fileName);
    if (!existsSync(filePath)) {
      throw new NarrationError(
        "MISSING_AUDIO_FILE",
        `Expected synthesized audio file "${cue.fileName}" was not generated.`
      );
    }
    const duration = measureAudioDuration(filePath, runner);
    measuredCues.push({
      sceneId: cue.sceneId,
      filePath,
      duration,
      sceneDuration: cue.sceneDuration,
      fits: duration <= cue.sceneDuration,
    });
  }

  validateNarrationTiming(measuredCues, warnings, timingPolicy);

  const audioMap = new Map(measuredCues.map((c) => [c.sceneId, c]));
  const speechManifest = generateSpeechCuesForStoryboard(sb, audioMap, { outputDir });

  return {
    outputDir,
    reused: false,
    engine: resolvedEngine,
    voice,
    cues: measuredCues,
    speechCues: speechManifest,
    warnings,
  };
}

export const USAGE = `ShipShow Voiceover: Storyboard-Driven Narration Synthesizer

Usage: shipshow voiceover --storyboard <path> [options]

Options:
  --storyboard <path>       Path to approved storyboard.json (required)
  --output-dir, --out <path> Output directory for synthesized .wav files (default: validation_run/narration)
  --voice <voice_code>      Neural voice code (default: af_heart, options: am_adam, af_bella, etc.)
  --engine <auto|kokoro|sapi> TTS engine preference (default: auto)
  --speed <float>           Speech rate multiplier between 0.8 and 1.3 (default: 1.05)
  --timing-policy <policy>  Timing policy: warn (default) or strict
  --force                   Regenerate voiceover audio even if existing cues are present
  --help, -h                Show this help message
`;

export function main(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      process.stdout.write(USAGE);
      return 0;
    }
    if (a === "--force") {
      args.force = true;
    } else if (a === "--storyboard") {
      args.storyboard = argv[++i];
    } else if (a.startsWith("--storyboard=")) {
      args.storyboard = a.slice(13);
    } else if (a === "--output-dir" || a === "--out") {
      args.outputDir = argv[++i];
    } else if (a.startsWith("--output-dir=")) {
      args.outputDir = a.slice(13);
    } else if (a.startsWith("--out=")) {
      args.outputDir = a.slice(6);
    } else if (a === "--voice") {
      args.voice = argv[++i];
    } else if (a.startsWith("--voice=")) {
      args.voice = a.slice(8);
    } else if (a === "--engine") {
      args.engine = argv[++i];
    } else if (a.startsWith("--engine=")) {
      args.engine = a.slice(9);
    } else if (a === "--speed") {
      args.speed = parseFloat(argv[++i]);
    } else if (a.startsWith("--speed=")) {
      args.speed = parseFloat(a.slice(8));
    } else if (a === "--timing-policy") {
      args.timingPolicy = argv[++i];
    } else if (a.startsWith("--timing-policy=")) {
      args.timingPolicy = a.slice(16);
    }
  }

  if (!args.storyboard) {
    process.stderr.write("Error (MISSING_ARGUMENT): Option --storyboard is required.\n\n" + USAGE);
    return 2;
  }

  const sbPath = path.resolve(args.storyboard);
  if (!existsSync(sbPath)) {
    process.stderr.write(`Error (STORYBOARD_NOT_FOUND): Storyboard file not found: "${sbPath}".\n`);
    return 3;
  }

  let sb;
  try {
    sb = JSON.parse(readFileSync(sbPath, "utf8"));
  } catch (err) {
    process.stderr.write(`Error (INVALID_STORYBOARD_JSON): Failed to parse storyboard JSON: ${err.message}\n`);
    return 3;
  }

  // Enforce independent approval integrity gate on narration render path
  const review = sb.review_summary;
  if (!review || review.status !== "approved") {
    process.stderr.write(`Error (NOT_APPROVED): Storyboard review status is "${review?.status || "unreviewed"}". Only approved storyboards can generate narration.\n`);
    return 3;
  }
  if (!verifyApprovalSignature(sb)) {
    process.stderr.write(`Error (TAMPERED_APPROVAL): Storyboard approval signature is invalid, missing, or tampered. Re-approve storyboard before generating voiceover.\n`);
    return 3;
  }

  const outDir = args.outputDir || path.resolve("validation_run/narration");
  try {
    const res = synthesizeVoiceover({
      storyboardPath: sbPath,
      storyboard: sb,
      outputDir: path.resolve(outDir),
      voice: args.voice || "af_heart",
      engine: args.engine || "auto",
      speed: args.speed || 1.05,
      timingPolicy: args.timingPolicy || "warn",
      force: args.force || false,
    });
    process.stdout.write(`Voiceover synthesis complete: ${res.cues.length} cues ready in "${res.outputDir}".\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`Error (${err.code || "INTERNAL"}): ${err.message}\n`);
    return err.exitCode || 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const code = main();
  process.exit(code);
}
