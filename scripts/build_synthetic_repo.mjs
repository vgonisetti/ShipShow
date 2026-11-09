import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function createSyntheticRepo(repoDir) {
  if (fs.existsSync(repoDir)) {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
  fs.mkdirSync(repoDir, { recursive: true });

  const runGit = (args) => {
    const res = spawnSync("git", args, {
      cwd: repoDir,
      encoding: "utf8",
      windowsHide: true,
    });
    if (res.status !== 0) {
      throw new Error(`Git error (${args.join(" ")}): ${res.stderr || res.stdout}`);
    }
    return res.stdout.trim();
  };

  // Init git repo
  runGit(["init", "-b", "main"]);
  runGit(["config", "user.name", "ShipShow Synthetics"]);
  runGit(["config", "user.email", "synthetics@shipshow.dev"]);

  // 1. docker-compose.yml
  const composeYml = `services:
  web:
    build: ./web
    ports:
      - "3000:3000"
    environment:
      - API_URL=http://api:8080
    depends_on:
      - api
  api:
    build: ./api
    ports:
      - "8080:8080"
    environment:
      - DATABASE_URL=postgres://db:5432/appdb
      - REDIS_URL=redis://queue:6379
    depends_on:
      - db
      - queue
  worker:
    build: ./worker
    environment:
      - REDIS_URL=redis://queue:6379
      - DATABASE_URL=postgres://db:5432/appdb
    depends_on:
      - queue
      - db
  db:
    image: postgres:15
    ports:
      - "5432:5432"
  queue:
    image: redis:7-alpine
    ports:
      - "6379:6379"
`;
  fs.writeFileSync(path.join(repoDir, "docker-compose.yml"), composeYml);

  // 2. web/
  fs.mkdirSync(path.join(repoDir, "web", "src", "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "web", "package.json"),
    JSON.stringify(
      {
        name: "@cloudpulse/web",
        version: "1.0.0",
        dependencies: {
          next: "^14.0.0",
          react: "^18.2.0",
          "react-dom": "^18.2.0",
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(repoDir, "web", "src", "pages", "index.tsx"),
    `import React from 'react';

export default function Dashboard() {
  React.useEffect(() => {
    fetch('http://api:8080/api/metrics')
      .then(r => r.json())
      .catch(console.error);
  }, []);

  return <div>CloudPulse Web Dashboard</div>;
}
`
  );

  // 3. api/
  fs.mkdirSync(path.join(repoDir, "api", "src"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "api", "package.json"),
    JSON.stringify(
      {
        name: "@cloudpulse/api",
        version: "1.0.0",
        dependencies: {
          express: "^4.19.0",
          pg: "^8.11.0",
          redis: "^4.6.0",
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(repoDir, "api", "src", "server.ts"),
    `import express from 'express';
import { Pool } from 'pg';
import { createClient } from 'redis';

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const redis = createClient({ url: process.env.REDIS_URL });

app.get('/api/metrics', async (req, res) => {
  const result = await pool.query('SELECT * FROM cluster_metrics LIMIT 50');
  await redis.publish('telemetry.events', JSON.stringify({ event: 'metrics_queried' }));
  res.json(result.rows);
});

app.listen(8080);
`
  );

  // 4. worker/
  fs.mkdirSync(path.join(repoDir, "worker", "src"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "worker", "package.json"),
    JSON.stringify(
      {
        name: "@cloudpulse/worker",
        version: "1.0.0",
        dependencies: {
          bullmq: "^5.0.0",
          pg: "^8.11.0",
          redis: "^4.6.0",
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(repoDir, "worker", "src", "processor.ts"),
    `import { Pool } from 'pg';
import { createClient } from 'redis';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const redis = createClient({ url: process.env.REDIS_URL });

async function processQueue() {
  await redis.publish('worker.heartbeat', 'online');
  await pool.query('INSERT INTO metric_summaries (computed_at) VALUES (NOW())');
}

processQueue();
`
  );

  // 5. db/ and queue/
  fs.mkdirSync(path.join(repoDir, "db"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "db", "schema.sql"),
    `CREATE TABLE cluster_metrics (id SERIAL PRIMARY KEY, p99_latency FLOAT, active_nodes INT);
CREATE TABLE metric_summaries (id SERIAL PRIMARY KEY, computed_at TIMESTAMP);
`
  );

  fs.mkdirSync(path.join(repoDir, "queue"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "queue", "redis.conf"), `maxmemory 256mb\nmaxmemory-policy allkeys-lru\n`);

  // Unsupported file for negative test / unsupported list verification
  fs.writeFileSync(path.join(repoDir, "unsupported_data.bin"), Buffer.from([0x00, 0x01, 0x02, 0xff]));

  // Initial Git Commit (v1.0.0)
  runGit(["add", "."]);
  runGit(["commit", "-m", "feat: initial CloudPulse microservice architecture (v1.0.0)"]);
  runGit(["tag", "v1.0.0"]);

  // Release changes (v1.1.0): Modify api/src/server.ts and worker/src/processor.ts
  fs.appendFileSync(
    path.join(repoDir, "api", "src", "server.ts"),
    `\napp.post('/api/telemetry/ingest', async (req, res) => {\n  await pool.query('INSERT INTO cluster_metrics VALUES (DEFAULT, 14.2, 128)');\n  res.status(201).json({ status: 'ok' });\n});\n`
  );
  fs.appendFileSync(
    path.join(repoDir, "worker", "src", "processor.ts"),
    `\n// Batch anomaly detection processing\nconsole.log('Batch detection active');\n`
  );

  runGit(["add", "api/src/server.ts", "worker/src/processor.ts"]);
  runGit(["commit", "-m", "feat: high-throughput telemetry ingestion and batch anomaly processing (v1.1.0)"]);
  runGit(["tag", "v1.1.0"]);

  console.log(`Synthetic repository initialized at ${repoDir} with tags v1.0.0 and v1.1.0.`);
}

if (process.argv[1] && process.argv[1].endsWith("build_synthetic_repo.mjs")) {
  const target = path.resolve("validation_run/phase_11_0/synthetic_repo");
  createSyntheticRepo(target);
}
