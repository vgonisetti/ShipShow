// tests/repo/propose-diagrams.test.mjs
// Unit and integration tests for ShipShow Phase 11.0 Diagram Proposals & Storyboard Generator.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  proposeDiagramScenes,
  buildDraftStoryboard,
  layoutPortraitNodes,
  MAX_DIAGRAM_NODES,
} from "../../scripts/repo/propose-diagrams.mjs";
import { resolveSafeZone, SUPPORTED_PLATFORM_PROFILES } from "../../scripts/render/presentation.mjs";
import { validateMotionScene } from "../../scripts/render/motion-scene.mjs";
import { validate } from "../helpers/validate-schema.mjs";
import { STORYBOARD_SCHEMA } from "../helpers/cli.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ARCH_SCHEMA = JSON.parse(readFileSync(path.resolve(here, "../../schemas/architecture-graph.schema.json"), "utf8"));

function createMockArchitectureGraph({ includeRuntimeFlows = true, componentCount = 4, ambiguities = [] } = {}) {
  const compTypes = ["webapp", "service", "worker", "database", "queue"];
  const components = [];
  for (let i = 0; i < componentCount; i++) {
    const id = `service-${i + 1}`;
    const type = compTypes[i % compTypes.length];
    const comp = {
      id,
      label: `Service ${i + 1} (${type})`,
      type,
      root_path: `apps/${id}`,
      source_files: [`apps/${id}/index.ts`],
      change_status: i === 0 ? "changed" : i === 1 ? "impacted" : "unchanged",
      technology: i % 2 === 0 ? "Node.js" : "Go",
      description: `Service ${i + 1} mock component`,
      ports: [3000 + i],
    };
    if (type === "service") {
      comp.framework = "Express";
    }
    components.push(comp);
  }

  const relationships = [
    {
      id: "rel-1-depends-2",
      source: "service-1",
      target: "service-2",
      relationship_type: "depends_on",
      category: "static_dependency",
      observation_type: "observed",
      confidence: 1.0,
      source_file: "docker-compose.yml",
      line_range: [10, 10],
      raw_snippet: "depends_on: [service-2]",
      explanation: "Explicit depends_on relationship",
    },
  ];

  if (includeRuntimeFlows && componentCount >= 2) {
    relationships.push({
      id: "rel-1-calls-2",
      source: "service-1",
      target: "service-2",
      relationship_type: "calls_api",
      category: "runtime_data_flow",
      observation_type: "observed",
      confidence: 0.95,
      source_file: "apps/service-1/index.ts",
      line_range: [42, 42],
      raw_snippet: "fetch('http://service-2:3001/api/data')",
      explanation: "HTTP client call observed in index.ts",
    });
  }

  return {
    schema_version: "1.0.0",
    tool: { name: "repo-architecture-analyzer", version: "0.1.0" },
    repository: {
      path: "synthetic-repo",
      from_ref: "v1.0.0",
      to_ref: "v1.1.0",
      commit_count: 2,
      changed_files_count: 3,
    },
    components,
    relationships,
    summary: {
      total_components: components.length,
      changed_components: 1,
      impacted_components: 1,
      total_relationships: relationships.length,
      observed_relationships: relationships.length,
      inferred_relationships: 0,
      unsupported_files_count: 0,
      ambiguities_count: ambiguities.length,
    },
    unsupported_files: [],
    ambiguities,
    warnings: [],
  };
}

test("Architecture Graph Schema: mock graph complies with architecture-graph.schema.json", () => {
  const graph = createMockArchitectureGraph();
  const errors = validate(ARCH_SCHEMA, graph);
  assert.deepEqual(errors, []);
});

test("Motion Scene Validation: generated 16:9 scenes pass motion scene schema", () => {
  const graph = createMockArchitectureGraph({ includeRuntimeFlows: true });
  const proposals = proposeDiagramScenes(graph, { format: "16:9" });

  assert.ok(proposals.dependency_map, "dependency_map proposal generated");
  assert.ok(proposals.event_flow, "event_flow proposal generated");
  assert.ok(proposals.impact_map, "impact_map proposal generated");

  // validateMotionScene does not throw on valid scenes
  assert.doesNotThrow(() => validateMotionScene(proposals.dependency_map.motion_scene));
  assert.doesNotThrow(() => validateMotionScene(proposals.event_flow.motion_scene));
  assert.doesNotThrow(() => validateMotionScene(proposals.impact_map.motion_scene));
});

test("Portrait Layout (9:16): canvas dimensions and coordinate bounds stay inside canvas", () => {
  const graph = createMockArchitectureGraph({ includeRuntimeFlows: true, componentCount: 5 });
  const proposals = proposeDiagramScenes(graph, { format: "9:16" });

  const scene = proposals.dependency_map.motion_scene;
  assert.equal(scene.canvas.width, 1080);
  assert.equal(scene.canvas.height, 1920);

  // All nodes must be within canvas boundaries
  for (const node of scene.nodes) {
    assert.ok(node.x >= 0, `Node ${node.id} x (${node.x}) >= 0`);
    assert.ok(node.y >= 0, `Node ${node.id} y (${node.y}) >= 0`);
    assert.ok(
      node.x + node.width <= 1080,
      `Node ${node.id} right edge (${node.x + node.width}) <= 1080`
    );
    assert.ok(
      node.y + node.height <= 1920,
      `Node ${node.id} bottom edge (${node.y + node.height}) <= 1920`
    );
  }

  assert.doesNotThrow(() => validateMotionScene(scene));
});

test("Event Flow Suppression: suppressed when no runtime flows are present in repo evidence", () => {
  const graphNoRuntime = createMockArchitectureGraph({ includeRuntimeFlows: false });
  const proposals = proposeDiagramScenes(graphNoRuntime, { format: "16:9" });

  assert.equal(proposals.event_flow.supported, false);
  assert.equal(proposals.event_flow.motion_scene, undefined);
  assert.ok(proposals.event_flow.reason.includes("No proven runtime data flows"));
});

test("Draft Storyboard: complies with storyboard schema, enforces pending_review & render_ready: false", () => {
  const graph = createMockArchitectureGraph({ includeRuntimeFlows: true });
  const proposals = proposeDiagramScenes(graph, { format: "16:9" });
  const storyboard = buildDraftStoryboard(graph, proposals, "16:9");

  // Validate against storyboard.schema.json
  const errors = validate(STORYBOARD_SCHEMA, storyboard);
  assert.deepEqual(errors, [], `Storyboard schema violations: ${errors.join("\n")}`);

  // Safety gates must be strictly locked
  assert.equal(storyboard.review_summary.status, "pending_review");
  assert.equal(storyboard.review_summary.render_ready, false);
  assert.ok(storyboard.review_summary.approval_blockers.length > 0);
  assert.ok(
    storyboard.review_summary.approval_blockers.some((b) => b.toLowerCase().includes("human review and approval"))
  );

  // All scenes must be marked pending_review
  assert.ok(storyboard.scenes.length >= 2);
  for (const sc of storyboard.scenes) {
    assert.equal(sc.visual_source, "animated_diagram");
    assert.equal(sc.scene_review_status, "pending_review");
    assert.ok(sc.motion_scene, "scene has embedded motion_scene descriptor");
  }
});

test("Complexity Bounds: caps maximum nodes in a diagram to MAX_DIAGRAM_NODES (7)", () => {
  const denseGraph = createMockArchitectureGraph({ includeRuntimeFlows: true, componentCount: 15 });
  const proposals = proposeDiagramScenes(denseGraph, { format: "16:9" });

  const depScene = proposals.dependency_map.motion_scene;
  assert.ok(
    depScene.nodes.length <= MAX_DIAGRAM_NODES,
    `depScene.nodes.length (${depScene.nodes.length}) <= ${MAX_DIAGRAM_NODES}`
  );
  assert.ok(depScene.nodes.length >= 2);

  assert.doesNotThrow(() => validateMotionScene(depScene));
});

test("Ambiguity Propagation: ambiguous relationships are surfaced in storyboard unresolved_items", () => {
  const graphWithAmbiguity = createMockArchitectureGraph({
    includeRuntimeFlows: true,
    ambiguities: [
      {
        source: "api-gateway",
        target: "db-service",
        candidates: ["db-primary", "db-replica"],
        reason: "DATABASE_URL points to generic db hostname matching multiple containers.",
      },
    ],
  });

  const proposals = proposeDiagramScenes(graphWithAmbiguity, { format: "16:9" });
  const storyboard = buildDraftStoryboard(graphWithAmbiguity, proposals, "16:9");

  assert.equal(storyboard.unresolved_items.length, 1);
  assert.equal(storyboard.unresolved_items[0].type, "ambiguous_match");
  assert.ok(
    storyboard.review_summary.approval_blockers.some((b) => b.includes("ambiguous architecture relationships"))
  );
});

test("Phase 13.2: Portrait Diagram Layout with Safe Zone stays strictly within platform clearance coordinates", () => {
  const rawNodes = [
    { id: "node-1", label: "Web\\n(webapp)", type: "webapp", fill: "#1E293B", stroke: "#3B82F6" },
    { id: "node-2", label: "API Gateway\\n(service)", type: "service", fill: "#1E293B", stroke: "#3B82F6" },
    { id: "node-3", label: "Worker\\n(worker)", type: "worker", fill: "#1E293B", stroke: "#3B82F6" },
    { id: "node-4", label: "Database\\n(database)", type: "database", fill: "#1E293B", stroke: "#3B82F6" },
  ];

  for (const profile of SUPPORTED_PLATFORM_PROFILES) {
    const safeZone = resolveSafeZone(profile);
    const positioned = layoutPortraitNodes(rawNodes, 1080, 1920, { safeZone });

    assert.equal(positioned.length, rawNodes.length);

    for (const node of positioned) {
      // Must be horizontally within the safe zone
      assert.ok(
        node.x >= safeZone.left,
        `Profile ${profile}: Node ${node.id} x (${node.x}) >= safeZone.left (${safeZone.left})`
      );
      assert.ok(
        node.x + node.width <= 1080 - safeZone.right,
        `Profile ${profile}: Node ${node.id} right edge (${node.x + node.width}) <= safeZone right limit (${1080 - safeZone.right})`
      );

      // Must be vertically within the safe zone
      assert.ok(
        node.y >= safeZone.top,
        `Profile ${profile}: Node ${node.id} y (${node.y}) >= safeZone.top (${safeZone.top})`
      );
      assert.ok(
        node.y + node.height <= 1920 - safeZone.bottom,
        `Profile ${profile}: Node ${node.id} bottom edge (${node.y + node.height}) <= safeZone bottom limit (${1920 - safeZone.bottom})`
      );

      // Labels and identity preserved verbatim
      const original = rawNodes.find((r) => r.id === node.id);
      assert.equal(node.label, original.label);
      assert.equal(node.type, original.type);
    }
  }
});

test("Phase 13.2: Portrait Diagram Layout scales node height and spacing responsively for large node counts", () => {
  const denseNodes = [];
  for (let i = 1; i <= 7; i++) {
    denseNodes.push({
      id: `svc-${i}`,
      label: `Service ${i}\\n(worker)`,
      type: "worker",
      fill: "#1E293B",
      stroke: "#10B981",
    });
  }

  const safeZone = resolveSafeZone("universal");
  const positioned = layoutPortraitNodes(denseNodes, 1080, 1920, { safeZone });

  assert.equal(positioned.length, 7);

  // Assert that nodes scale down responsively and do not overlap
  for (let i = 0; i < positioned.length - 1; i++) {
    const curr = positioned[i];
    const next = positioned[i + 1];
    assert.ok(
      curr.y + curr.height <= next.y,
      `Node ${curr.id} (bottom: ${curr.y + curr.height}) must not overlap next node ${next.id} (top: ${next.y})`
    );
  }

  // All nodes must be within universal safe bounds
  for (const node of positioned) {
    assert.ok(node.y >= safeZone.top, `Node ${node.id} y >= safeZone.top`);
    assert.ok(node.y + node.height <= 1920 - safeZone.bottom, `Node ${node.id} bottom <= 1920 - safeZone.bottom`);
    assert.ok(node.x >= safeZone.left, `Node ${node.id} x >= safeZone.left`);
    assert.ok(node.x + node.width <= 1080 - safeZone.right, `Node ${node.id} right <= 1080 - safeZone.right`);
  }
});

test("Phase 13.2: proposeDiagramScenes and buildDraftStoryboard support shorts_config with safe-zone clearance", () => {
  const graph = createMockArchitectureGraph({ includeRuntimeFlows: true, componentCount: 4 });
  const shortsConfig = {
    platform_profile: "tiktok",
    caption_style: "kinetic_pop",
  };

  const proposals = proposeDiagramScenes(graph, {
    format: "9:16",
    shortsConfig,
  });

  const safeZone = resolveSafeZone("tiktok");
  const depScene = proposals.dependency_map.motion_scene;

  // Nodes must be within TikTok clearance
  for (const node of depScene.nodes) {
    assert.ok(node.x >= safeZone.left, `depScene node ${node.id} x >= tiktok left`);
    assert.ok(node.x + node.width <= 1080 - safeZone.right, `depScene node ${node.id} right <= tiktok right`);
    assert.ok(node.y >= safeZone.top, `depScene node ${node.id} y >= tiktok top`);
    assert.ok(node.y + node.height <= 1920 - safeZone.bottom, `depScene node ${node.id} bottom <= tiktok bottom`);
  }

  const storyboard = buildDraftStoryboard(graph, proposals, {
    format: "9:16",
    shorts_config: shortsConfig,
  });

  assert.deepEqual(storyboard.metadata.shorts_config, shortsConfig);
  assert.equal(storyboard.metadata.format, "9:16");
  assert.equal(storyboard.metadata.layout_template, "mobile_portrait");
});
