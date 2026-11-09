// scripts/build_phase_11_1_repo.mjs
// Deterministically creates a clean multi-service test repository with Git release range v1.0.0..v1.1.0
// for ShipShow Phase 11.1 End-to-End Acceptance.

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..");
const TARGET_DIR = path.resolve(ROOT, "validation_run/phase_11_1/test_repo");

console.log(`Setting up test repository at "${TARGET_DIR}"...`);

if (existsSync(TARGET_DIR)) {
  rmSync(TARGET_DIR, { recursive: true, force: true });
}
mkdirSync(TARGET_DIR, { recursive: true });

function git(cmd) {
  return execSync(`git ${cmd}`, {
    cwd: TARGET_DIR,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "ShipShow Release Robot",
      GIT_AUTHOR_EMAIL: "robot@shipshow.internal",
      GIT_COMMITTER_NAME: "ShipShow Release Robot",
      GIT_COMMITTER_EMAIL: "robot@shipshow.internal",
    },
  });
}

git("init");
git("config user.name \"ShipShow Release Robot\"");
git("config user.email \"robot@shipshow.internal\"");

// 1. Docker Compose
const composeContent = `version: "3.8"

services:
  gateway:
    image: node:20-alpine
    ports:
      - "8080:8080"
    environment:
      INGEST_URL: http://ingest:4000
    depends_on:
      - ingest

  ingest:
    image: node:20-alpine
    ports:
      - "4000:4000"
    environment:
      REDIS_URL: redis://stream:6379
      DATABASE_URL: postgres://timescale:5432/metrics
    depends_on:
      - stream
      - timescale

  pipeline:
    image: golang:1.22-alpine
    environment:
      REDIS_URL: redis://stream:6379
      DATABASE_URL: postgres://timescale:5432/metrics
    depends_on:
      - stream
      - timescale

  timescale:
    image: postgres:15-alpine
    ports:
      - "5432:5432"
    environment:
      POSTGRES_DB: metrics

  stream:
    image: redis:7-alpine
    ports:
      - "6379:6379"
`;
writeFileSync(path.join(TARGET_DIR, "docker-compose.yml"), composeContent, "utf8");

// 2. Gateway Service
mkdirSync(path.join(TARGET_DIR, "apps/gateway/src"), { recursive: true });
writeFileSync(
  path.join(TARGET_DIR, "apps/gateway/package.json"),
  JSON.stringify(
    {
      name: "gateway",
      version: "1.0.0",
      description: "API Gateway and ingress router",
      dependencies: { express: "^4.19.2" },
    },
    null,
    2
  ),
  "utf8"
);
writeFileSync(
  path.join(TARGET_DIR, "apps/gateway/src/index.ts"),
  `import express from 'express';

const app = express();
app.use(express.json());

app.post('/api/telemetry', async (req, res) => {
  const response = await fetch('http://ingest:4000/api/collect', {
    method: 'POST',
    body: JSON.stringify(req.body),
    headers: { 'Content-Type': 'application/json' }
  });
  const data = await response.json();
  res.status(200).json(data);
});

app.listen(8080, () => console.log('Gateway active on port 8080'));
`,
  "utf8"
);

// 3. Ingest Service
mkdirSync(path.join(TARGET_DIR, "apps/ingest/src"), { recursive: true });
writeFileSync(
  path.join(TARGET_DIR, "apps/ingest/package.json"),
  JSON.stringify(
    {
      name: "ingest",
      version: "1.0.0",
      description: "High-throughput telemetry ingestion service",
      dependencies: { express: "^4.19.2", redis: "^4.6.13", pg: "^8.11.5" },
    },
    null,
    2
  ),
  "utf8"
);
writeFileSync(
  path.join(TARGET_DIR, "apps/ingest/src/collector.ts"),
  `import express from 'express';
import { createClient } from 'redis';
import { Pool } from 'pg';

const app = express();
const redis = createClient({ url: process.env.REDIS_URL });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.post('/api/collect', async (req, res) => {
  const payload = req.body;
  await redis.publish('telemetry-events', JSON.stringify(payload));
  await pool.query('INSERT INTO event_log (received_at) VALUES (NOW())');
  res.json({ ok: true, timestamp: Date.now() });
});

app.listen(4000, () => console.log('Ingest service listening on port 4000'));
`,
  "utf8"
);

// 4. Pipeline Service (Go)
mkdirSync(path.join(TARGET_DIR, "services/pipeline"), { recursive: true });
writeFileSync(
  path.join(TARGET_DIR, "services/pipeline/go.mod"),
  `module github.com/pulse/pipeline

go 1.22

require (
\tgithub.com/gin-gonic/gin v1.9.1
\tgithub.com/lib/pq v1.10.9
)
`,
  "utf8"
);
writeFileSync(
  path.join(TARGET_DIR, "services/pipeline/main.go"),
  `package main

import (
\t"database/sql"
\t_ "github.com/lib/pq"
\t"github.com/gin-gonic/gin"
)

func main() {
\tdb, _ := sql.Open("postgres", "postgres://timescale:5432/metrics?sslmode=disable")
\tr := gin.Default()
\tr.GET("/metrics/health", func(c *gin.Context) {
\t\tc.JSON(200, gin.H{"status": "healthy"})
\t})
\tr.Run(":9090")
}
`,
  "utf8"
);

// 5. Database Schema
mkdirSync(path.join(TARGET_DIR, "database"), { recursive: true });
writeFileSync(
  path.join(TARGET_DIR, "database/schema.sql"),
  `CREATE TABLE event_log (
  id BIGSERIAL PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL
);
`,
  "utf8"
);

// Commit initial version v1.0.0
git("add .");
git('commit -m "Initial commit: PulseMesh multi-service architecture (v1.0.0)"');
git("tag v1.0.0");
console.log("Tagged v1.0.0 commit.");

// Now make release changes for v1.1.0:
// 1. Gateway: Add batch telemetry endpoint
writeFileSync(
  path.join(TARGET_DIR, "apps/gateway/src/index.ts"),
  `import express from 'express';

const app = express();
app.use(express.json());

app.post('/api/telemetry', async (req, res) => {
  const response = await fetch('http://ingest:4000/api/collect', {
    method: 'POST',
    body: JSON.stringify(req.body),
    headers: { 'Content-Type': 'application/json' }
  });
  const data = await response.json();
  res.status(200).json(data);
});

// v1.1.0: High-throughput batch streaming endpoint
app.post('/api/batch', async (req, res) => {
  const response = await fetch('http://ingest:4000/api/batch-collect', {
    method: 'POST',
    body: JSON.stringify(req.body),
    headers: { 'Content-Type': 'application/json' }
  });
  const data = await response.json();
  res.status(202).json(data);
});

app.listen(8080, () => console.log('Gateway active on port 8080'));
`,
  "utf8"
);

// 2. Ingest: Add batch ingestion and async buffering
writeFileSync(
  path.join(TARGET_DIR, "apps/ingest/src/collector.ts"),
  `import express from 'express';
import { createClient } from 'redis';
import { Pool } from 'pg';

const app = express();
const redis = createClient({ url: process.env.REDIS_URL });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.post('/api/collect', async (req, res) => {
  const payload = req.body;
  await redis.publish('telemetry-events', JSON.stringify(payload));
  await pool.query('INSERT INTO event_log (received_at) VALUES (NOW())');
  res.json({ ok: true, timestamp: Date.now() });
});

// v1.1.0: Batch ingestion handler
app.post('/api/batch-collect', async (req, res) => {
  const batches = req.body.batches || [];
  for (const item of batches) {
    await redis.publish('telemetry-events', JSON.stringify(item));
  }
  await pool.query('INSERT INTO event_log (received_at) VALUES (NOW())');
  res.json({ ok: true, count: batches.length });
});

app.listen(4000, () => console.log('Ingest service listening on port 4000'));
`,
  "utf8"
);

git("add .");
git('commit -m "feat(telemetry): implement batch ingestion pipeline and streaming buffering (v1.1.0)"');
git("tag v1.1.0");
console.log("Tagged v1.1.0 commit.");

console.log("Test repository built successfully!");
