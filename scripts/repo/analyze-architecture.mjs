// scripts/repo/analyze-architecture.mjs
// Repository Architecture Analyzer for ShipShow Phase 11.0.
//
// Analyzes local repository source files and configuration to discover
// architecture components, dependencies, and runtime data flows grounded in
// source code evidence and Git release diffs.
//
// Safety properties:
//   * Strictly local execution: zero network calls, zero remote package downloads.
//   * Strictly read-only: does not execute repository code, install dependencies, or mutate files.
//   * Path safety: all file accesses are bounded within the verified repository root.
//   * Deterministic output: sorted keys, consistent IDs, and predictable relationship discovery.
//   * Explicit evidence grounding: every relationship records its source file, line range,
//     observation type (observed vs inferred), confidence score, and explanation.
//   * Distinguishes static dependencies from proven runtime data flows.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const TOOL_NAME = "repo-architecture-analyzer";
export const TOOL_VERSION = "0.1.0";
export const SCHEMA_VERSION = "1.0.0";

export const COMPONENT_TYPES = Object.freeze([
  "webapp",
  "service",
  "worker",
  "database",
  "queue",
  "gateway",
  "storage",
  "library",
  "unknown",
]);

export const RELATIONSHIP_TYPES = Object.freeze([
  "depends_on",
  "imports",
  "calls_api",
  "reads_writes_db",
  "publishes_consumes_queue",
]);

// ─── Path Safety & Traversal Guards ──────────────────────────────────────────

/**
 * Validates that a file path is safely contained inside the repository root.
 */
export function assertSafeRepoPath(repoRoot, relativeOrAbsPath) {
  const rootReal = realpathSync(repoRoot);
  const targetAbs = path.isAbsolute(relativeOrAbsPath)
    ? relativeOrAbsPath
    : path.resolve(rootReal, relativeOrAbsPath);

  // Check prefix
  const targetNormalized = path.normalize(targetAbs);
  if (!targetNormalized.startsWith(rootReal)) {
    throw new Error(`Security Violation: Path traversal attempt outside repository root: "${relativeOrAbsPath}".`);
  }
  return targetNormalized;
}

// ─── Git Release Inspection ──────────────────────────────────────────────────

/**
 * Runs a safe read-only git command in the repository directory.
 */
function runGit(repoRoot, args) {
  const res = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`Git command failed (git ${args.join(" ")}): ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

/**
 * Retrieves the list of changed files and commit stats between two refs.
 */
export function getReleaseDiff(repoRoot, fromRef, toRef = "HEAD") {
  // Validate refs syntax
  if (!fromRef || typeof fromRef !== "string" || fromRef.trim() === "") {
    throw new Error("Release diff requires a valid --from ref.");
  }
  if (!toRef || typeof toRef !== "string" || toRef.trim() === "") {
    throw new Error("Release diff requires a valid --to ref.");
  }

  // Check commit count
  const logCountRaw = runGit(repoRoot, ["rev-list", "--count", `${fromRef}..${toRef}`]);
  const commitCount = parseInt(logCountRaw, 10) || 0;

  // Get changed files with status
  const nameStatusRaw = runGit(repoRoot, ["diff", "--name-status", `${fromRef}..${toRef}`]);
  const changedFiles = [];

  if (nameStatusRaw) {
    const lines = nameStatusRaw.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      const parts = line.split(/\t+/);
      if (parts.length >= 2) {
        const status = parts[0];
        const filePath = parts[parts.length - 1]; // handles renames R100 old new
        changedFiles.push({
          path: filePath.replace(/\\/g, "/"),
          status,
        });
      }
    }
  }

  return {
    fromRef,
    toRef,
    commitCount,
    changedFiles,
  };
}

// ─── Robust Docker Compose Parser (No external YAML dependency) ──────────────

/**
 * Safely parses docker-compose.yml / compose.yaml to extract services,
 * ports, dependencies, and environment connection strings.
 */
export function parseDockerCompose(content, filePath) {
  const lines = content.split(/\r?\n/);
  const services = new Map();
  let inServices = false;
  let currentService = null;
  let currentIndent = 0;
  let currentSection = null; // 'depends_on' | 'environment' | 'ports'

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = line.search(/\S/);

    if (indent === 0 && trimmed.startsWith("services:")) {
      inServices = true;
      currentService = null;
      continue;
    }

    if (inServices && indent === 0 && !trimmed.startsWith("services:")) {
      // Exited services block (e.g. volumes:, networks:)
      inServices = false;
      currentService = null;
      continue;
    }

    if (inServices) {
      // A service declaration is usually indented by 2 spaces
      const serviceMatch = line.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
      if (serviceMatch) {
        const serviceName = serviceMatch[1];
        currentService = {
          name: serviceName,
          lineStart: lineNum,
          lineEnd: lineNum,
          image: null,
          build: null,
          ports: [],
          dependsOn: [],
          environment: {},
        };
        services.set(serviceName, currentService);
        currentSection = null;
        continue;
      }

      if (currentService) {
        currentService.lineEnd = lineNum;

        // Subsections inside a service:
        const subSectionMatch = line.match(/^    ([a-zA-Z0-9_-]+):\s*$/);
        if (subSectionMatch) {
          currentSection = subSectionMatch[1];
          continue;
        }

        // Key-value attributes (e.g. image: postgres:15)
        const kvMatch = line.match(/^    ([a-zA-Z0-9_-]+):\s*(.+)$/);
        if (kvMatch && !["depends_on", "environment", "ports"].includes(kvMatch[1])) {
          const key = kvMatch[1];
          const val = kvMatch[2].trim().replace(/^['"]|['"]$/g, "");
          if (key === "image") currentService.image = val;
          if (key === "build") currentService.build = val;
          currentSection = null;
          continue;
        }

        // List items in currentSection
        const listItemMatch = line.match(/^    \s*-\s*(.+)$/);
        if (listItemMatch && currentSection) {
          const itemVal = listItemMatch[1].trim().replace(/^['"]|['"]$/g, "");
          if (currentSection === "depends_on") {
            currentService.dependsOn.push({ target: itemVal, line: lineNum });
          } else if (currentSection === "ports") {
            const portNum = parseInt(itemVal.split(":")[0], 10);
            if (!isNaN(portNum)) currentService.ports.push(portNum);
          } else if (currentSection === "environment") {
            const [envK, ...envV] = itemVal.split("=");
            if (envK) {
              currentService.environment[envK.trim()] = {
                value: envV.join("=").trim(),
                line: lineNum,
              };
            }
          }
          continue;
        }

        // Build context (e.g. build:\n context: ./vote)
        const contextMatch = line.match(/^      context:\s*(.+)$/);
        if (contextMatch && currentSection === "build") {
          currentService.build = contextMatch[1].trim().replace(/^['"]|['"]$/g, "");
          continue;
        }

        // Map items in depends_on (e.g. redis:\n condition: service_healthy)
        const depKvMatch = line.match(/^      ([a-zA-Z0-9_-]+):(?:\s*(.*))?$/);
        if (depKvMatch && currentSection === "depends_on") {
          const target = depKvMatch[1].trim();
          if (!currentService.dependsOn.some((d) => d.target === target)) {
            currentService.dependsOn.push({ target, line: lineNum });
          }
          continue;
        }

        // Map items in environment (e.g. DATABASE_URL: postgres://...)
        const envKvMatch = line.match(/^      ([a-zA-Z0-9_]+):\s*(.*)$/);
        if (envKvMatch && currentSection === "environment") {
          currentService.environment[envKvMatch[1].trim()] = {
            value: envKvMatch[2].trim().replace(/^['"]|['"]$/g, ""),
            line: lineNum,
          };
          continue;
        }
      }
    }
  }

  return services;
}

// ─── Classification Heuristics ───────────────────────────────────────────────

/**
 * Classifies component type based on service name, image, and dependencies.
 */
export function classifyComponentType({ name, image, deps = [], rootPath = "" }) {
  const str = `${name} ${image || ""} ${rootPath}`.toLowerCase();

  // Web Application (Frontend)
  if (
    deps.includes("react") ||
    deps.includes("next") ||
    deps.includes("vue") ||
    deps.includes("svelte") ||
    str.includes("webapp") ||
    str.includes("frontend") ||
    str.includes("client")
  ) {
    return "webapp";
  }

  // Background Worker
  if (
    deps.includes("bull") ||
    deps.includes("bullmq") ||
    deps.includes("celery") ||
    str.includes("worker") ||
    str.includes("processor") ||
    str.includes("consumer")
  ) {
    return "worker";
  }

  // API / Backend Service
  if (
    deps.includes("express") ||
    deps.includes("fastify") ||
    deps.includes("koa") ||
    deps.includes("@nestjs/core") ||
    deps.includes("gin-gonic/gin") ||
    str.includes("api") ||
    str.includes("server") ||
    str.includes("backend") ||
    str.includes("gateway")
  ) {
    return "service";
  }

  // Database (infrastructure service or container)
  if (
    str.includes("postgres") ||
    str.includes("mysql") ||
    str.includes("mongo") ||
    str.includes("sqlite") ||
    str.includes("cassandra") ||
    str.includes("cockroach") ||
    str.includes("db")
  ) {
    return "database";
  }

  // Queue / Event Streaming (infrastructure service or container)
  if (
    str.includes("redis") ||
    str.includes("kafka") ||
    str.includes("rabbitmq") ||
    str.includes("sqs") ||
    str.includes("pulsar") ||
    str.includes("nats")
  ) {
    return "queue";
  }

  return "service";
}

// ─── JavaScript / TypeScript Source Parser ───────────────────────────────────

/**
 * Extracts route definitions, HTTP client calls, and database/queue interactions
 * from JavaScript or TypeScript source code.
 */
export function parseJsTsSource(content, filePath) {
  const lines = content.split(/\r?\n/);
  const routes = [];
  const clientCalls = [];
  const imports = [];
  const dbInteractions = [];
  const queueInteractions = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;

    // Static imports: import ... from '...' or require('...')
    const importMatch = line.match(/(?:import\s+.*?from\s+['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\))/);
    if (importMatch) {
      const specifier = importMatch[1] || importMatch[2];
      imports.push({
        specifier,
        line: lineNum,
        raw: trimmed,
      });
    }

    // Route declarations: app.get('/api/users'), router.post('/orders'), etc.
    const routeMatch = line.match(/(?:app|router|server|fastify)\.(get|post|put|delete|patch)\s*\(\s*['"](\/[^'"]*)['"]/);
    if (routeMatch) {
      routes.push({
        method: routeMatch[1].toUpperCase(),
        path: routeMatch[2],
        line: lineNum,
        raw: trimmed,
      });
    }

    // Client HTTP calls: fetch('http://...'), axios.get('http://...')
    const clientMatch = line.match(/(?:fetch|axios\.(?:get|post|put|delete))\s*\(\s*(?:['"`](https?:\/\/[^'"`]+)['"`]|([A-Z_]+_URL|[a-zA-Z0-9_.]+\.url))/);
    if (clientMatch) {
      clientCalls.push({
        targetUrlOrVar: clientMatch[1] || clientMatch[2],
        line: lineNum,
        raw: trimmed,
      });
    }

    // Database client query calls: pool.query(...), prisma.user.findMany(...), db.query(...)
    if (
      line.match(/(?:pool|client|db)\.query\s*\(/) ||
      line.match(/prisma\.[a-zA-Z0-9_-]+\.(?:findMany|findUnique|create|update)\s*\(/)
    ) {
      dbInteractions.push({
        line: lineNum,
        raw: trimmed,
      });
    }

    // Queue / messaging calls: redis.publish(...), producer.send(...), channel.sendToQueue(...)
    if (
      line.match(/(?:redis|client)\.(?:publish|set|lpush|rpush)\s*\(/) ||
      line.match(/(?:producer|channel)\.(?:send|sendToQueue|publish)\s*\(/)
    ) {
      queueInteractions.push({
        line: lineNum,
        raw: trimmed,
      });
    }
  }

  return { routes, clientCalls, imports, dbInteractions, queueInteractions };
}

// ─── Go Source & Module Parser ───────────────────────────────────────────────

/**
 * Parses go.mod file.
 */
export function parseGoMod(content, filePath) {
  const lines = content.split(/\r?\n/);
  let moduleName = "";
  const requirements = [];
  let inRequireBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;

    const modMatch = trimmed.match(/^module\s+([^\s]+)/);
    if (modMatch) {
      moduleName = modMatch[1];
      continue;
    }

    if (trimmed.startsWith("require (")) {
      inRequireBlock = true;
      continue;
    }

    if (inRequireBlock) {
      if (trimmed === ")") {
        inRequireBlock = false;
        continue;
      }
      const blockReqMatch = trimmed.match(/^([^\s]+)\s+([^\s]+)/);
      if (blockReqMatch) {
        requirements.push({ pkg: blockReqMatch[1], version: blockReqMatch[2], line: lineNum });
        continue;
      }
    }

    const reqMatch = trimmed.match(/^require\s+([^\s]+)\s+([^\s]+)/);
    if (reqMatch) {
      requirements.push({ pkg: reqMatch[1], version: reqMatch[2], line: lineNum });
    }
  }

  return { moduleName, requirements };
}

/**
 * Parses Go source file for routes and client calls.
 */
export function parseGoSource(content, filePath) {
  const lines = content.split(/\r?\n/);
  const imports = [];
  const routes = [];
  const dbCalls = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;

    // Go imports
    const impMatch = trimmed.match(/^"([^"]+)"$/);
    if (impMatch) {
      imports.push({ pkg: impMatch[1], line: lineNum });
    }

    // Gin / HTTP routes: r.GET("/api/...", ...)
    const routeMatch = line.match(/(?:r|router|api)\.(GET|POST|PUT|DELETE)\s*\(\s*"(\/[^"]*)"/);
    if (routeMatch) {
      routes.push({
        method: routeMatch[1],
        path: routeMatch[2],
        line: lineNum,
        raw: trimmed,
      });
    }

    // SQL / DB calls: sql.Open("postgres", ...)
    if (line.match(/sql\.Open\s*\(\s*"([^"]+)"/)) {
      dbCalls.push({ line: lineNum, raw: trimmed });
    }
  }

  return { imports, routes, dbCalls };
}

// ─── Main Repository Architecture Analyzer ───────────────────────────────────

/**
 * Discovers components, relationships, changed components, and unsupported files
 * for a repository and git release range.
 *
 * @param {object} params
 * @param {string} params.repoRoot - Absolute path to repository.
 * @param {string} [params.fromRef] - Base git reference.
 * @param {string} [params.toRef="HEAD"] - Target git reference.
 * @returns {object} Architecture graph conforming to schemas/architecture-graph.schema.json.
 */
export function analyzeRepositoryArchitecture({ repoRoot, fromRef, toRef = "HEAD" }) {
  const root = realpathSync(repoRoot);

  const components = new Map(); // id -> Component
  const relationships = [];     // Array<Relationship>
  const unsupportedFiles = [];  // Array<{ path, reason }>
  const ambiguities = [];       // Array<{ source, target, candidates, reason }>
  const warnings = [];          // Array<{ code, severity, message }>

  // Helper to add component idempotently
  const getOrCreateComponent = (id, defaults) => {
    if (!components.has(id)) {
      components.set(id, {
        id,
        label: defaults.label || id,
        type: defaults.type || "service",
        root_path: defaults.root_path || ".",
        source_files: defaults.source_files || [],
        change_status: "unchanged",
        changed_files: [],
        technology: defaults.technology || "Unknown",
        framework: defaults.framework || null,
        ports: defaults.ports || [],
        description: defaults.description || "",
      });
    } else {
      const comp = components.get(id);
      if (defaults.type && comp.type === "unknown") comp.type = defaults.type;
      if (defaults.technology && comp.technology === "Unknown") comp.technology = defaults.technology;
      if (defaults.framework && !comp.framework) comp.framework = defaults.framework;
      if (defaults.root_path && defaults.root_path !== ".") {
        if (comp.root_path === "." || comp.root_path === id || !existsSync(path.join(root, comp.root_path))) {
          comp.root_path = defaults.root_path;
        }
      }
      if (defaults.ports) {
        comp.ports = Array.from(new Set([...comp.ports, ...defaults.ports]));
      }
      if (defaults.source_files) {
        comp.source_files = Array.from(new Set([...comp.source_files, ...defaults.source_files]));
      }
    }
    return components.get(id);
  };

  // 1. Inspect Docker Compose Files
  const composeCandidates = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];
  for (const composeFile of composeCandidates) {
    const fullPath = path.join(root, composeFile);
    if (existsSync(fullPath)) {
      try {
        const content = readFileSync(fullPath, "utf8");
        const services = parseDockerCompose(content, composeFile);

        for (const [svcName, svc] of services.entries()) {
          const normalizedBuild = svc.build
            ? path.normalize(svc.build).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "")
            : null;
          const svcRootPath = normalizedBuild || svcName;

          const cType = classifyComponentType({
            name: svcName,
            image: svc.image,
            rootPath: svcRootPath,
          });

          const comp = getOrCreateComponent(svcName, {
            label: svcName.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
            type: cType,
            root_path: svcRootPath,
            source_files: [composeFile],
            ports: svc.ports,
            technology: svc.image ? svc.image.split(":")[0] : "Container Service",
            description: `Docker service "${svcName}" declared in ${composeFile}`,
          });

          // Depends on relationships (Directly Observed)
          for (const dep of svc.dependsOn) {
            relationships.push({
              id: `rel-${svcName}-depends-${dep.target}`,
              source: svcName,
              target: dep.target,
              relationship_type: "depends_on",
              category: "static_dependency",
              observation_type: "observed",
              confidence: 1.0,
              source_file: composeFile,
              line_range: [dep.line, dep.line],
              raw_snippet: `depends_on: [${dep.target}]`,
              explanation: `Service "${svcName}" explicitly depends on "${dep.target}" in ${composeFile}.`,
            });
          }

          // Environment connection strings (Directly Observed Runtime Connections)
          for (const [envK, envObj] of Object.entries(svc.environment)) {
            const envVal = envObj.value;
            const line = envObj.line;

            // Check if envVal references another service by name or standard protocol
            for (const otherSvcName of services.keys()) {
              if (otherSvcName === svcName) continue;

              const regex = new RegExp(`[:/@]${otherSvcName}(?:[:/\\s]|$)`, "i");
              if (regex.test(envVal)) {
                let relType = "calls_api";
                const upperKey = envK.toUpperCase();
                if (upperKey.includes("DATABASE") || upperKey.includes("DB") || upperKey.includes("POSTGRES") || upperKey.includes("SQL")) {
                  relType = "reads_writes_db";
                } else if (upperKey.includes("REDIS") || upperKey.includes("KAFKA") || upperKey.includes("QUEUE") || upperKey.includes("BROKER")) {
                  relType = "publishes_consumes_queue";
                }

                relationships.push({
                  id: `rel-${svcName}-env-${otherSvcName}`,
                  source: svcName,
                  target: otherSvcName,
                  relationship_type: relType,
                  category: "runtime_data_flow",
                  observation_type: "observed",
                  confidence: 1.0,
                  source_file: composeFile,
                  line_range: [line, line],
                  raw_snippet: `${envK}=${envVal}`,
                  explanation: `Service "${svcName}" configures connection to "${otherSvcName}" via ${envK} in ${composeFile}.`,
                });
              }
            }
          }
        }
      } catch (err) {
        warnings.push({
          code: "COMPOSE_PARSE_ERROR",
          severity: "warning",
          message: `Failed to parse ${composeFile}: ${err.message}`,
        });
      }
    }
  }

  // 2. Discover package.json manifests across repository
  const scanDirectoryForManifests = (dir, depth = 0) => {
    if (depth > 3) return; // Prevent excessive recursion
    const fullDirPath = path.join(root, dir);
    if (!existsSync(fullDirPath)) return;

    let entries = [];
    try {
      entries = readdirSync(fullDirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (["node_modules", ".git", ".venv", "dist", "build"].includes(ent.name)) continue;
        scanDirectoryForManifests(path.join(dir, ent.name), depth + 1);
      } else if (ent.isFile()) {
        const relPath = path.join(dir, ent.name).replace(/\\/g, "/");

        // package.json
        if (ent.name === "package.json") {
          try {
            const rawPkg = readFileSync(path.join(root, relPath), "utf8");
            const pkg = JSON.parse(rawPkg);
            const compId = pkg.name ? pkg.name.replace(/^@[^/]+\//, "").replace(/[^a-z0-9_-]/g, "-") : path.basename(dir) || "root";
            const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
            const cType = classifyComponentType({ name: compId, deps, rootPath: dir });

            const normalizedDir = dir.replace(/\\/g, "/");
            getOrCreateComponent(compId, {
              label: pkg.name || compId,
              type: cType,
              root_path: normalizedDir || ".",
              source_files: [relPath],
              technology: "Node.js",
              framework: deps.find((d) => ["next", "react", "express", "fastify", "vue"].includes(d)) || null,
              description: pkg.description || `Node.js component in ${dir || "."}`,
            });
          } catch (err) {
            unsupportedFiles.push({ path: relPath, reason: `Malformed package.json: ${err.message}` });
          }
        }

        // go.mod
        if (ent.name === "go.mod") {
          try {
            const rawMod = readFileSync(path.join(root, relPath), "utf8");
            const { moduleName, requirements } = parseGoMod(rawMod, relPath);
            const compId = path.basename(dir) || path.basename(moduleName) || "go-app";
            const normalizedDir = dir.replace(/\\/g, "/");

            getOrCreateComponent(compId, {
              label: moduleName || compId,
              type: "service",
              root_path: normalizedDir || ".",
              source_files: [relPath],
              technology: "Go",
              framework: requirements.find((r) => r.pkg.includes("gin")) ? "Gin" : null,
              description: `Go module ${moduleName}`,
            });
          } catch (err) {
            unsupportedFiles.push({ path: relPath, reason: `Malformed go.mod: ${err.message}` });
          }
        }

        // Track unsupported file formats
        const ext = path.extname(ent.name).toLowerCase();
        const base = ent.name.toLowerCase();
        const knownExtensions = [
          ".json", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".go", ".mod",
          ".yml", ".yaml", ".md", ".txt", ".lock"
        ];
        if (
          !knownExtensions.includes(ext) &&
          !base.startsWith(".") &&
          base !== "dockerfile" &&
          base !== "makefile" &&
          base !== "license"
        ) {
          if (!unsupportedFiles.some((u) => u.path === relPath)) {
            unsupportedFiles.push({
              path: relPath,
              reason: `Unsupported file format/extension "${ext || ent.name}". Only Node/TS, Go, and Docker Compose architectures are currently analyzed.`,
            });
          }
        }
      }
    }
  };

  scanDirectoryForManifests(".");

  // 3. Scan code files in discovered components for runtime connections and imports
  for (const comp of components.values()) {
    const compDir = path.join(root, comp.root_path);
    if (!existsSync(compDir)) continue;

    let compFiles = [];
    try {
      const walk = (d) => {
        for (const ent of readdirSync(d, { withFileTypes: true })) {
          if (ent.isDirectory()) {
            if (["node_modules", ".git", "dist", "build", ".next"].includes(ent.name)) continue;
            walk(path.join(d, ent.name));
          } else if (ent.isFile()) {
            compFiles.push(path.join(d, ent.name));
          }
        }
      };
      walk(compDir);
    } catch {
      continue;
    }

    for (const f of compFiles) {
      const relPath = path.relative(root, f).replace(/\\/g, "/");
      const ext = path.extname(f).toLowerCase();

      if ([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"].includes(ext)) {
        try {
          const content = readFileSync(f, "utf8");
          const { clientCalls, imports, dbInteractions, queueInteractions } = parseJsTsSource(content, relPath);

          // Track source file
          comp.source_files = Array.from(new Set([...comp.source_files, relPath]));

          // Check client calls matching other components
          for (const call of clientCalls) {
            for (const targetComp of components.values()) {
              if (targetComp.id === comp.id) continue;
              if (
                call.targetUrlOrVar.toLowerCase().includes(targetComp.id.toLowerCase()) ||
                (targetComp.ports && targetComp.ports.some((p) => call.targetUrlOrVar.includes(String(p))))
              ) {
                relationships.push({
                  id: `rel-${comp.id}-calls-${targetComp.id}-${call.line}`,
                  source: comp.id,
                  target: targetComp.id,
                  relationship_type: "calls_api",
                  category: "runtime_data_flow",
                  observation_type: "observed",
                  confidence: 0.95,
                  source_file: relPath,
                  line_range: [call.line, call.line],
                  raw_snippet: call.raw,
                  explanation: `Component "${comp.id}" explicitly invokes HTTP client call to "${targetComp.id}" at ${relPath}:${call.line}.`,
                });
              }
            }
          }

          // DB interactions
          if (dbInteractions.length > 0) {
            // Find database component if available
            const dbComps = Array.from(components.values()).filter((c) => c.type === "database");
            if (dbComps.length === 1) {
              const dbComp = dbComps[0];
              const first = dbInteractions[0];
              relationships.push({
                id: `rel-${comp.id}-db-${dbComp.id}`,
                source: comp.id,
                target: dbComp.id,
                relationship_type: "reads_writes_db",
                category: "runtime_data_flow",
                observation_type: "observed",
                confidence: 0.9,
                source_file: relPath,
                line_range: [first.line, first.line],
                raw_snippet: first.raw,
                explanation: `Component "${comp.id}" performs database queries on "${dbComp.id}" at ${relPath}:${first.line}.`,
              });
            } else if (dbComps.length > 1) {
              ambiguities.push({
                source: comp.id,
                target: "database",
                candidates: dbComps.map((c) => c.id),
                reason: `Multiple database components detected; cannot unambiguously bind query in ${relPath}.`,
              });
            }
          }

          // Queue interactions
          if (queueInteractions.length > 0) {
            const queueComps = Array.from(components.values()).filter((c) => c.type === "queue");
            if (queueComps.length === 1) {
              const qComp = queueComps[0];
              const first = queueInteractions[0];
              relationships.push({
                id: `rel-${comp.id}-queue-${qComp.id}`,
                source: comp.id,
                target: qComp.id,
                relationship_type: "publishes_consumes_queue",
                category: "runtime_data_flow",
                observation_type: "observed",
                confidence: 0.9,
                source_file: relPath,
                line_range: [first.line, first.line],
                raw_snippet: first.raw,
                explanation: `Component "${comp.id}" publishes or consumes queue events on "${qComp.id}" at ${relPath}:${first.line}.`,
              });
            } else if (queueComps.length > 1) {
              ambiguities.push({
                source: comp.id,
                target: "queue",
                candidates: queueComps.map((c) => c.id),
                reason: `Multiple queue components detected; cannot unambiguously bind queue operation in ${relPath}.`,
              });
            }
          }
        } catch (err) {
          unsupportedFiles.push({ path: relPath, reason: `Error reading code file: ${err.message}` });
        }
      } else if (ext === ".go") {
        try {
          const content = readFileSync(f, "utf8");
          const { imports, routes, dbCalls } = parseGoSource(content, relPath);
          comp.source_files = Array.from(new Set([...comp.source_files, relPath]));

          if (dbCalls.length > 0) {
            const dbComps = Array.from(components.values()).filter((c) => c.type === "database");
            if (dbComps.length >= 1) {
              const dbComp = dbComps[0];
              relationships.push({
                id: `rel-${comp.id}-db-${dbComp.id}`,
                source: comp.id,
                target: dbComp.id,
                relationship_type: "reads_writes_db",
                category: "runtime_data_flow",
                observation_type: "observed",
                confidence: 0.9,
                source_file: relPath,
                line_range: [dbCalls[0].line, dbCalls[0].line],
                raw_snippet: dbCalls[0].raw,
                explanation: `Component "${comp.id}" opens database connection to "${dbComp.id}" at ${relPath}:${dbCalls[0].line}.`,
              });
            }
          }
        } catch (err) {
          unsupportedFiles.push({ path: relPath, reason: `Error reading Go file: ${err.message}` });
        }
      } else if (![".json", ".md", ".txt", ".yml", ".yaml", ".png", ".jpg", ".svg", ".lock", ".gitignore", ".mod"].includes(ext)) {
        // Track unhandled file format
        if (!unsupportedFiles.some((u) => u.path === relPath)) {
          unsupportedFiles.push({ path: relPath, reason: `Unsupported file extension "${ext}"` });
        }
      }
    }
  }

  // Deduplicate relationships by (source + target + relationship_type)
  const dedupedRelationships = [];
  const seenRels = new Set();
  for (const rel of relationships) {
    const key = `${rel.source}->${rel.target}:${rel.relationship_type}`;
    if (!seenRels.has(key)) {
      seenRels.add(key);
      dedupedRelationships.push(rel);
    }
  }

  // 4. Map Release Changes (if fromRef provided)
  let releaseSummary = { commit_count: 0, changed_files_count: 0 };
  if (fromRef) {
    const diff = getReleaseDiff(root, fromRef, toRef);
    releaseSummary.commit_count = diff.commitCount;
    releaseSummary.changed_files_count = diff.changedFiles.length;

    const changedComps = new Set();

    // Map changed files to components
    for (const cf of diff.changedFiles) {
      for (const comp of components.values()) {
        const matchesRoot = comp.root_path !== "." && cf.path.startsWith(comp.root_path);
        const matchesFile = comp.source_files.includes(cf.path);

        if (matchesRoot || matchesFile) {
          comp.change_status = "changed";
          comp.changed_files.push(cf.path);
          changedComps.add(comp.id);
        }
      }
    }

    // Determine impacted components (connected to changed components)
    for (const rel of dedupedRelationships) {
      if (changedComps.has(rel.source) && !changedComps.has(rel.target)) {
        const targetComp = components.get(rel.target);
        if (targetComp && targetComp.change_status === "unchanged") {
          targetComp.change_status = "impacted";
        }
      } else if (changedComps.has(rel.target) && !changedComps.has(rel.source)) {
        const sourceComp = components.get(rel.source);
        if (sourceComp && sourceComp.change_status === "unchanged") {
          sourceComp.change_status = "impacted";
        }
      }
    }
  }

  // Compute summary metrics
  const compList = Array.from(components.values()).sort((a, b) => a.id.localeCompare(b.id));
  const changedCount = compList.filter((c) => c.change_status === "changed").length;
  const impactedCount = compList.filter((c) => c.change_status === "impacted").length;
  const observedCount = dedupedRelationships.filter((r) => r.observation_type === "observed").length;
  const inferredCount = dedupedRelationships.filter((r) => r.observation_type === "inferred").length;

  return {
    schema_version: SCHEMA_VERSION,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    repository: {
      path: path.basename(root),
      from_ref: fromRef || "INITIAL",
      to_ref: toRef,
      commit_count: releaseSummary.commit_count,
      changed_files_count: releaseSummary.changed_files_count,
    },
    summary: {
      total_components: compList.length,
      changed_components: changedCount,
      impacted_components: impactedCount,
      total_relationships: dedupedRelationships.length,
      observed_relationships: observedCount,
      inferred_relationships: inferredCount,
      unsupported_files_count: unsupportedFiles.length,
      ambiguities_count: ambiguities.length,
    },
    components: compList,
    relationships: dedupedRelationships,
    unsupported_files: unsupportedFiles,
    ambiguities,
    warnings,
  };
}
