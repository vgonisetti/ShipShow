// scripts/doctor.mjs
// Environment Doctor: inspects local system dependencies, disk health, schemas,
// and media tools, reporting actionable diagnostics for ShipShow.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statfsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_NAME = "shipshow-doctor";
export const TOOL_VERSION = "0.2.0";

export const MIN_NODE_VERSION = [22, 0, 0];
export const MIN_GIT_VERSION = [2, 30, 0];
export const MIN_FREE_DISK_GB = 1.0;
export const RECOMMENDED_FREE_DISK_GB = 2.5;

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROJECT_ROOT = path.resolve(SCRIPT_DIR, "..");

function parseSemver(vStr) {
  const match = (vStr || "").match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [0, 0, 0];
  return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
}

function gte(a, b) {
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] >= b[2];
}

export function checkNode(currentVersion = process.version, projectRoot = DEFAULT_PROJECT_ROOT) {
  const parsed = parseSemver(currentVersion);
  const versionOk = gte(parsed, MIN_NODE_VERSION);

  // Check required package dependencies
  let nodeModulesOk = false;
  try {
    const pkgPath = path.join(projectRoot, "package.json");
    if (existsSync(pkgPath)) {
      const nmPath = path.join(projectRoot, "node_modules");
      if (existsSync(nmPath)) {
        nodeModulesOk = true;
      } else {
        const parentNm = path.resolve(projectRoot, "..");
        if (path.basename(parentNm) === "node_modules" && existsSync(parentNm)) {
          nodeModulesOk = true;
        }
      }
    }
  } catch {}

  const ok = versionOk && nodeModulesOk;
  const status = ok ? "PASS" : "FAIL";

  let remediation = null;
  if (!versionOk) {
    remediation = `Node.js >= ${MIN_NODE_VERSION.join(".")} is required. Found ${currentVersion}. Download from https://nodejs.org`;
  } else if (!nodeModulesOk) {
    remediation = `node_modules directory missing in ${projectRoot}. Run "npm install" from the project root.`;
  }

  return {
    name: "Node.js & Dependencies",
    category: "required",
    required: true,
    status,
    ok,
    version: currentVersion,
    minVersion: MIN_NODE_VERSION.join("."),
    details: {
      version: currentVersion,
      hasNodeModules: nodeModulesOk,
    },
    remediation,
  };
}

export function checkGit(runner = spawnSync) {
  try {
    const res = runner("git", ["--version"], { encoding: "utf8", windowsHide: true });
    if (res.status !== 0 || !res.stdout) {
      return {
        name: "Git CLI",
        category: "required",
        status: "FAIL",
        ok: false,
        version: null,
        minVersion: MIN_GIT_VERSION.join("."),
        remediation: "Git executable not found on PATH. Install from https://git-scm.com",
      };
    }
    const versionMatch = res.stdout.match(/git version (\d+\.\d+\.\d+)/);
    const verStr = versionMatch ? versionMatch[1] : res.stdout.trim();
    const parsed = parseSemver(verStr);
    const ok = gte(parsed, MIN_GIT_VERSION);
    return {
      name: "Git CLI",
      category: "required",
      required: true,
      status: ok ? "PASS" : "FAIL",
      ok,
      version: verStr,
      minVersion: MIN_GIT_VERSION.join("."),
      remediation: ok ? null : `Git >= ${MIN_GIT_VERSION.join(".")} required. Found ${verStr}. Update from https://git-scm.com`,
    };
  } catch (err) {
    return {
      name: "Git CLI",
      category: "required",
      required: true,
      status: "FAIL",
      ok: false,
      version: null,
      minVersion: MIN_GIT_VERSION.join("."),
      remediation: `Failed to execute git: ${err.message}. Ensure git is installed and on PATH.`,
    };
  }
}

export function checkFfmpeg(runner = spawnSync) {
  let ffmpegOk = false;
  let ffprobeOk = false;
  let ffmpegVer = null;
  let ffprobeVer = null;

  try {
    const res = runner("ffmpeg", ["-version"], { encoding: "utf8", windowsHide: true });
    if (res.status === 0 && res.stdout) {
      ffmpegOk = true;
      const m = res.stdout.match(/ffmpeg version ([^\s]+)/);
      ffmpegVer = m ? m[1] : "found";
    }
  } catch {}

  try {
    const res = runner("ffprobe", ["-version"], { encoding: "utf8", windowsHide: true });
    if (res.status === 0 && res.stdout) {
      ffprobeOk = true;
      const m = res.stdout.match(/ffprobe version ([^\s]+)/);
      ffprobeVer = m ? m[1] : "found";
    }
  } catch {}

  const ok = ffmpegOk && ffprobeOk;
  return {
    name: "FFmpeg & ffprobe",
    category: "required",
    required: true,
    status: ok ? "PASS" : "FAIL",
    ok,
    version: ffmpegVer,
    details: {
      ffmpeg: { ok: ffmpegOk, version: ffmpegVer },
      ffprobe: { ok: ffprobeOk, version: ffprobeVer },
    },
    remediation: ok
      ? null
      : "FFmpeg and ffprobe are required for media ingestion and video rendering.\n   Install via: winget install Gyan.FFmpeg (Windows), brew install ffmpeg (macOS), or apt install ffmpeg (Linux).",
  };
}

export function checkHyperframes(projectRoot = DEFAULT_PROJECT_ROOT) {
  let hyperframesOk = false;
  let version = null;

  try {
    const pkgPath = path.join(projectRoot, "node_modules", "hyperframes", "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      hyperframesOk = true;
      version = pkg.version;
    } else {
      const req = createRequire(import.meta.url);
      const resolvedPkgPath = req.resolve("hyperframes/package.json");
      if (existsSync(resolvedPkgPath)) {
        const pkg = JSON.parse(readFileSync(resolvedPkgPath, "utf8"));
        hyperframesOk = true;
        version = pkg.version;
      }
    }
  } catch {}

  // Check for Chrome or Edge
  const browserPaths = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];

  let browserFound = null;
  for (const b of browserPaths) {
    if (existsSync(b)) {
      browserFound = b;
      break;
    }
  }

  const ok = hyperframesOk;
  return {
    name: "Hyperframes & Chromium",
    category: "required",
    required: true,
    status: ok ? "PASS" : "FAIL",
    ok,
    version,
    details: {
      hyperframesVersion: version,
      browserPath: browserFound,
    },
    remediation: ok
      ? null
      : "Hyperframes is not installed in node_modules. Run: npm install",
  };
}

export function checkSchemas(projectRoot = DEFAULT_PROJECT_ROOT) {
  const requiredFiles = [
    "schemas/storyboard.schema.json",
    "schemas/release-analysis.schema.json",
    "schemas/evidence-manifest.schema.json",
    "scripts/render/adapter.mjs",
    "scripts/render/presentation.mjs",
    "scripts/render/narration.mjs",
  ];

  const missing = [];
  for (const rel of requiredFiles) {
    const fullPath = path.join(projectRoot, rel);
    if (!existsSync(fullPath)) {
      missing.push(rel);
    }
  }

  const ok = missing.length === 0;
  return {
    name: "Schemas & Pipeline Scripts",
    category: "required",
    required: true,
    status: ok ? "PASS" : "FAIL",
    ok,
    details: {
      checked: requiredFiles.length,
      missing,
    },
    remediation: ok
      ? null
      : `Missing required schema or pipeline files: [${missing.join(", ")}]. Check repository checkout integrity.`,
  };
}

export function checkDiskSpace(projectRoot = DEFAULT_PROJECT_ROOT) {
  let freeGb = null;
  let ok = true;
  let status = "PASS";
  let remediation = null;

  try {
    if (typeof statfsSync === "function") {
      const stat = statfsSync(projectRoot);
      const freeBytes = (stat.bavail || stat.bfree) * stat.bsize;
      freeGb = Math.round((freeBytes / (1024 * 1024 * 1024)) * 100) / 100;

      if (freeGb < MIN_FREE_DISK_GB) {
        ok = false;
        status = "FAIL";
        remediation = `Available disk space (${freeGb} GB) is below the minimum required by Hyperframes (${MIN_FREE_DISK_GB} GB). Free up disk space before rendering.`;
      } else if (freeGb < RECOMMENDED_FREE_DISK_GB) {
        ok = true;
        status = "WARN";
        remediation = `Available disk space (${freeGb} GB) is low. We recommend at least ${RECOMMENDED_FREE_DISK_GB} GB free for complex multi-scene renders.`;
      }
    }
  } catch {}

  return {
    name: "Disk Health & Free Space",
    category: "required",
    required: true,
    status,
    ok,
    version: freeGb !== null ? `${freeGb} GB free` : null,
    details: {
      freeGb,
      minRequiredGb: MIN_FREE_DISK_GB,
      recommendedGb: RECOMMENDED_FREE_DISK_GB,
    },
    remediation,
  };
}

export function checkPython(runner = spawnSync) {
  const candidates = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  let pythonOk = false;
  let pythonVer = null;

  for (const cmd of candidates) {
    try {
      const res = runner(cmd, ["--version"], { encoding: "utf8", windowsHide: true });
      if (res.status === 0 && res.stdout) {
        pythonOk = true;
        pythonVer = res.stdout.trim();
        break;
      }
    } catch {}
  }

  return {
    name: "System Python (Optional)",
    category: "optional",
    required: false,
    status: pythonOk ? "PASS" : "WARN",
    ok: true, // Optional never causes fail
    version: pythonVer,
    remediation: pythonOk
      ? null
      : "Python is optional. Only required if you wish to run the local Kokoro neural TTS virtual environment.\n   Silent rendering and Windows SAPI do not require Python.",
  };
}

export function checkNeuralTts(projectRoot = DEFAULT_PROJECT_ROOT, runner = spawnSync) {
  const modelFile = path.join(projectRoot, "models", "kokoro", "kokoro-v1.0.onnx");
  const voicesFile = path.join(projectRoot, "models", "kokoro", "voices-v1.0.bin");
  const hasWeights = existsSync(modelFile) && existsSync(voicesFile);

  const isWin = process.platform === "win32";
  const venvPython = isWin
    ? path.join(projectRoot, ".venv_tts", "Scripts", "python.exe")
    : path.join(projectRoot, ".venv_tts", "bin", "python");

  const hasVenv = existsSync(venvPython);

  let hasKokoroPackage = false;
  if (hasVenv) {
    try {
      const res = runner(venvPython, ["-c", "import kokoro_onnx, soundfile; print('ok')"], {
        encoding: "utf8",
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout.includes("ok")) {
        hasKokoroPackage = true;
      }
    } catch {}
  }

  const configured = hasWeights && hasKokoroPackage;
  const status = configured ? "PASS" : "WARN";

  return {
    name: "Neural Voiceover (Kokoro ONNX)",
    category: "optional",
    required: false,
    status,
    ok: true, // Optional never causes overall failure
    version: configured ? "ready" : null,
    details: {
      hasModelWeights: hasWeights,
      hasVirtualEnv: hasVenv,
      hasKokoroPackage,
    },
    remediation: configured
      ? null
      : "Neural TTS is optional. SAPI or silent rendering (--no-audio) will be used if omitted.\n   To setup Kokoro: python -m venv .venv_tts && .venv_tts/Scripts/pip install kokoro-onnx soundfile",
  };
}

export function checkWindowsSapi(runner = spawnSync) {
  const isWin = process.platform === "win32";
  if (!isWin) {
    return {
      name: "Windows SAPI Speech",
      category: "optional",
      required: false,
      status: "WARN",
      ok: true,
      version: "N/A (Non-Windows OS)",
      remediation: "Windows SAPI is only applicable to Windows operating systems.",
    };
  }

  let voiceCount = 0;
  try {
    const res = runner("powershell.exe", [
      "-NoProfile",
      "-Command",
      "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices().Count",
    ], { encoding: "utf8", windowsHide: true });

    if (res.status === 0 && res.stdout) {
      voiceCount = parseInt(res.stdout.trim(), 10) || 0;
    }
  } catch {}

  const ok = voiceCount > 0;
  return {
    name: "Windows SAPI Speech",
    category: "optional",
    required: false,
    status: ok ? "PASS" : "WARN",
    ok: true,
    version: ok ? `${voiceCount} voices installed` : null,
    remediation: ok
      ? null
      : "No SAPI voices found enabled. Neural TTS or silent rendering can still be used.",
  };
}

export function runDoctor({ projectRoot = DEFAULT_PROJECT_ROOT, runner = spawnSync } = {}) {
  const checks = [
    checkNode(process.version, projectRoot),
    checkGit(runner),
    checkFfmpeg(runner),
    checkHyperframes(projectRoot),
    checkSchemas(projectRoot),
    checkDiskSpace(projectRoot),
    checkPython(runner),
    checkNeuralTts(projectRoot, runner),
    checkWindowsSapi(runner),
  ];

  const allRequiredPass = checks
    .filter((c) => c.category === "required")
    .every((c) => c.ok !== false && c.status !== "FAIL");

  return {
    projectRoot,
    checks,
    allRequiredPass,
  };
}

export function formatDoctorReport(results) {
  const lines = [
    "============================================================",
    "             ShipShow Environment Doctor                    ",
    "============================================================",
    `  Project Root: ${results.projectRoot}`,
    "",
    "--- Core Required Dependencies ------------------------------",
  ];

  const requiredChecks = results.checks.filter((c) => c.category === "required");
  const optionalChecks = results.checks.filter((c) => c.category === "optional");

  for (const c of requiredChecks) {
    const symbol = c.status === "PASS" ? "✔" : (c.status === "WARN" ? "⚠" : "✖");
    const ver = c.version ? ` (${c.version})` : "";
    lines.push(`  [${symbol}] ${c.name}${ver} : ${c.status}`);
    if (c.status !== "PASS" && c.remediation) {
      lines.push(`      → ${c.remediation.replace(/\n/g, "\n      → ")}`);
    }
  }

  lines.push("");
  lines.push("--- Optional Features & Speech Synthesis --------------------");
  for (const c of optionalChecks) {
    const symbol = c.status === "PASS" ? "✔" : "ℹ";
    const ver = c.version ? ` (${c.version})` : "";
    lines.push(`  [${symbol}] ${c.name}${ver} : ${c.status}`);
    if (c.status !== "PASS" && c.remediation) {
      lines.push(`      → ${c.remediation.replace(/\n/g, "\n      → ")}`);
    }
  }

  lines.push("");
  lines.push("------------------------------------------------------------");
  if (results.allRequiredPass) {
    const hasWarnings = requiredChecks.some((c) => c.status === "WARN");
    if (hasWarnings) {
      lines.push("  ✔ Core dependencies satisfied (with warnings). Ready to run ShipShow!");
    } else {
      lines.push("  ✔ All required dependencies are satisfied. Ready to run ShipShow!");
    }
  } else {
    lines.push("  ✖ Some required dependencies are missing or failing. Resolve them before rendering.");
  }
  lines.push("============================================================");

  return lines.join("\n");
}

export const DOCTOR_USAGE = `Usage: shipshow doctor [options]

Inspect local system dependencies, disk health, schemas, and media tools,
reporting actionable diagnostics for ShipShow.

Options:
  --json                 Output diagnostic report as structured JSON
  --project-root <path>  Target project directory to inspect (default: current project)
  --help, -h             Show this help message
`;

export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(DOCTOR_USAGE);
    return 0;
  }

  const isJson = argv.includes("--json");
  let projectRoot = DEFAULT_PROJECT_ROOT;

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--project-root" && i + 1 < argv.length) {
      projectRoot = path.resolve(argv[++i]);
    } else if (argv[i].startsWith("--project-root=")) {
      projectRoot = path.resolve(argv[i].slice(15));
    }
  }

  const report = runDoctor({ projectRoot });

  if (isJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    process.stdout.write(formatDoctorReport(report) + "\n");
  }

  return report.allRequiredPass ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const code = main();
  process.exit(code);
}
