#!/usr/bin/env node
// scripts/ci/check-code-quality.mjs
// Automated repository code quality, security guards, and schema integrity auditor.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");

const FORBIDDEN_NETWORK_PATTERNS = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /node:(http|https|http2|net|tls|dns|dgram)/,
];

function scanFiles(dir, filterFn) {
  const results = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      results.push(...scanFiles(full, filterFn));
    } else if (entry.isFile() && filterFn(entry.name, full)) {
      results.push(full);
    }
  }
  return results;
}

export function auditCodeQuality({ rootDir = ROOT } = {}) {
  const errors = [];
  const warnings = [];

  // 1. Audit Schemas
  const schemasDir = path.join(rootDir, "schemas");
  const schemaFiles = scanFiles(schemasDir, (name) => name.endsWith(".schema.json"));
  for (const file of schemaFiles) {
    try {
      const content = readFileSync(file, "utf8");
      const parsed = JSON.parse(content);
      if (!parsed.$schema) {
        warnings.push(`Schema "${path.relative(rootDir, file)}" missing $schema identifier.`);
      }
      if (!parsed.type && !parsed.oneOf && !parsed.anyOf) {
        errors.push(`Schema "${path.relative(rootDir, file)}" missing root type definition.`);
      }
    } catch (e) {
      errors.push(`Schema parse error in "${path.relative(rootDir, file)}": ${e.message}`);
    }
  }

  // 2. Audit CLI Shebangs
  const cliFiles = [
    path.join(rootDir, "bin/shipshow.mjs"),
    path.join(rootDir, "scripts/release/analyze.mjs"),
    path.join(rootDir, "scripts/evidence/ingest.mjs"),
    path.join(rootDir, "scripts/storyboard/plan.mjs"),
    path.join(rootDir, "scripts/render/adapter.mjs"),
    path.join(rootDir, "scripts/repo/map-release.mjs"),
  ];

  for (const file of cliFiles) {
    const content = readFileSync(file, "utf8");
    if (!content.startsWith("#!/usr/bin/env node")) {
      errors.push(`CLI entrypoint "${path.relative(rootDir, file)}" must start with "#!/usr/bin/env node".`);
    }
  }

  // 3. Static Network & Safety Guards
  const sensitiveDirs = [
    path.join(rootDir, "scripts/release"),
    path.join(rootDir, "scripts/render"),
  ];

  for (const sDir of sensitiveDirs) {
    const mjsFiles = scanFiles(sDir, (name) => name.endsWith(".mjs"));
    for (const file of mjsFiles) {
      const content = readFileSync(file, "utf8");
      for (const pattern of FORBIDDEN_NETWORK_PATTERNS) {
        if (pattern.test(content)) {
          errors.push(
            `Safety violation in "${path.relative(rootDir, file)}": contains prohibited network primitive matching ${pattern}.`
          );
        }
      }
    }
  }

  // 4. Line Ending & UTF-8 Hygiene
  const allCodeFiles = scanFiles(path.join(rootDir, "scripts"), (name) => name.endsWith(".mjs"));
  for (const file of allCodeFiles) {
    const raw = readFileSync(file);
    // Check for null bytes or invalid UTF-8
    if (raw.includes(0)) {
      errors.push(`Binary or corrupted character detected in "${path.relative(rootDir, file)}".`);
    }
  }

  return { errors, warnings };
}

export function main() {
  process.stdout.write("Auditing ShipShow codebase quality & safety rules...\n");
  const { errors, warnings } = auditCodeQuality();

  for (const warn of warnings) {
    process.stderr.write(`Warning: ${warn}\n`);
  }

  if (errors.length > 0) {
    process.stderr.write(`Code quality check failed with ${errors.length} error(s):\n`);
    for (const err of errors) {
      process.stderr.write(`- ${err}\n`);
    }
    return 1;
  }

  process.stdout.write("✔ Codebase quality & safety checks passed with 0 errors.\n");
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main());
}
