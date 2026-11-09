import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  assertSafeRepoPath,
  classifyComponentType,
  parseDockerCompose,
  parseJsTsSource,
  parseGoMod,
  parseGoSource,
  analyzeRepositoryArchitecture,
} from "../../scripts/repo/analyze-architecture.mjs";

test("Path Safety: assertSafeRepoPath accepts valid repo paths and rejects traversal", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-safe-path-"));
  try {
    const subFile = path.join(tmpDir, "src", "index.ts");
    fs.mkdirSync(path.dirname(subFile), { recursive: true });
    fs.writeFileSync(subFile, "export const a = 1;");

    // Valid path
    assert.doesNotThrow(() => assertSafeRepoPath(tmpDir, "src/index.ts"));

    // Traversal attack
    assert.throws(
      () => assertSafeRepoPath(tmpDir, "../../etc/passwd"),
      /Security Violation: Path traversal attempt/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Docker Compose: parses services, ports, depends_on, and environment variables", () => {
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
    image: node:20-alpine
    ports:
      - "8080:8080"
    environment:
      DATABASE_URL: postgres://db:5432/app
      REDIS_URL: redis://queue:6379
    depends_on:
      - db
      - queue
  db:
    image: postgres:15
    ports:
      - "5432:5432"
`;

  const services = parseDockerCompose(composeYml, "docker-compose.yml");
  assert.equal(services.size, 3);
  assert.ok(services.has("web"));
  assert.ok(services.has("api"));
  assert.ok(services.has("db"));

  const web = services.get("web");
  assert.equal(web.build, "./web");
  assert.deepEqual(web.ports, [3000]);
  assert.equal(web.dependsOn[0].target, "api");
  assert.equal(web.environment.API_URL.value, "http://api:8080");

  const api = services.get("api");
  assert.equal(api.image, "node:20-alpine");
  assert.equal(api.environment.DATABASE_URL.value, "postgres://db:5432/app");
  assert.equal(api.environment.REDIS_URL.value, "redis://queue:6379");
  assert.equal(api.dependsOn.length, 2);
});

test("Docker Compose: parses object-style depends_on map and build.context", () => {
  const composeYml = `services:
  vote:
    build:
      context: ./vote
      target: dev
    depends_on:
      redis:
        condition: service_healthy
  worker:
    image: worker:1.0
    depends_on:
      redis:
        condition: service_healthy
      db:
        condition: service_healthy
`;

  const services = parseDockerCompose(composeYml, "docker-compose.yml");
  assert.equal(services.size, 2);
  const vote = services.get("vote");
  assert.equal(vote.build, "./vote");
  assert.equal(vote.dependsOn.length, 1);
  assert.equal(vote.dependsOn[0].target, "redis");

  const worker = services.get("worker");
  assert.equal(worker.dependsOn.length, 2);
  assert.equal(worker.dependsOn[0].target, "redis");
  assert.equal(worker.dependsOn[1].target, "db");
});

test("Component Classification: categorizes databases, queues, webapps, services, workers", () => {
  assert.equal(classifyComponentType({ name: "postgres-db", image: "postgres:15" }), "database");
  assert.equal(classifyComponentType({ name: "redis-cache", image: "redis:7" }), "queue");
  assert.equal(classifyComponentType({ name: "kafka-broker", image: "confluentinc/cp-kafka" }), "queue");
  assert.equal(classifyComponentType({ name: "web-client", deps: ["react", "next"] }), "webapp");
  assert.equal(classifyComponentType({ name: "api-backend", deps: ["express", "pg"] }), "service");
  assert.equal(classifyComponentType({ name: "bg-worker", deps: ["bullmq"] }), "worker");
});

test("JS/TS Parser: extracts routes, client calls, DB interactions, and static imports", () => {
  const code = `
import express from 'express';
import { Pool } from 'pg';
import axios from 'axios';

const app = express();
const pool = new Pool();

app.get('/api/users', async (req, res) => {
  const users = await pool.query('SELECT * FROM users');
  const audit = await fetch('http://audit-service:9000/events');
  res.json(users);
});
`;

  const parsed = parseJsTsSource(code, "server.ts");
  assert.equal(parsed.imports.length, 3);
  assert.equal(parsed.routes.length, 1);
  assert.equal(parsed.routes[0].method, "GET");
  assert.equal(parsed.routes[0].path, "/api/users");
  assert.equal(parsed.dbInteractions.length, 1);
  assert.equal(parsed.clientCalls.length, 1);
  assert.ok(parsed.clientCalls[0].targetUrlOrVar.includes("audit-service:9000"));
});

test("False Runtime-Flow Guard: static import alone does NOT produce runtime data flow", () => {
  const code = `
import { helper } from './utils';
import config from '../config/settings.json';
`;
  const parsed = parseJsTsSource(code, "src/service.ts");
  assert.equal(parsed.imports.length, 2);
  assert.equal(parsed.clientCalls.length, 0);
  assert.equal(parsed.dbInteractions.length, 0);
  assert.equal(parsed.queueInteractions.length, 0);
});

test("Go Parser: extracts modules, routes, and SQL connections", () => {
  const goMod = `module github.com/example/ordersvc

go 1.22

require (
\tgithub.com/gin-gonic/gin v1.9.1
\tgithub.com/lib/pq v1.10.9
)
`;
  const parsedMod = parseGoMod(goMod, "go.mod");
  assert.equal(parsedMod.moduleName, "github.com/example/ordersvc");
  assert.equal(parsedMod.requirements.length, 2);

  const goCode = `package main

import (
\t"database/sql"
\t"github.com/gin-gonic/gin"
)

func main() {
\tdb, _ := sql.Open("postgres", "postgres://db:5432/app")
\tr := gin.Default()
\tr.GET("/api/orders", getOrders)
}
`;
  const parsedCode = parseGoSource(goCode, "main.go");
  assert.equal(parsedCode.routes.length, 1);
  assert.equal(parsedCode.routes[0].path, "/api/orders");
  assert.equal(parsedCode.dbCalls.length, 1);
});

test("Negative: Missing configuration gracefully produces empty components with warnings", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-empty-repo-"));
  try {
    const graph = analyzeRepositoryArchitecture({ repoRoot: tmpDir });
    assert.equal(graph.components.length, 0);
    assert.equal(graph.relationships.length, 0);
    assert.equal(graph.summary.total_components, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Negative: Unsupported file formats are tracked in unsupported_files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipshow-unsupported-files-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "binary.dat"), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(tmpDir, "data.unknownext"), "some custom text");

    const graph = analyzeRepositoryArchitecture({ repoRoot: tmpDir });
    assert.ok(graph.unsupported_files.some((u) => u.path.includes(".dat") || u.path.includes(".unknownext")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
