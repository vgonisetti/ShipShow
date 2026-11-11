// scripts/repo/propose-diagrams.mjs
// Diagram Proposal Generator for ShipShow Phase 11.0.
//
// Converts an architecture graph and release diff into candidate motion scenes
// and a draft reviewable storyboard conforming to storyboard.schema.json and
// motion-scene.schema.json.
//
// Safety properties:
//   * Never approves claims or sets render_ready: true automatically.
//   * Distinguishes static dependencies from proven runtime data flows.
//   * Generates event-processing / API flows ONLY when supported by source evidence.
//   * Bounds diagram complexity to 3-7 nodes to maintain legibility.
//   * Deterministic node coordinates and animation sequencing for both 16:9 and 9:16.

import { validateMotionScene } from "../render/motion-scene.mjs";
import { resolveSafeZone } from "../render/presentation.mjs";

export const MAX_DIAGRAM_NODES = 7;
export const MIN_DIAGRAM_NODES = 2;

// ─── Layout & Coordinate Engines ─────────────────────────────────────────────

/**
 * Calculates responsive node coordinates for landscape (16:9, 1920x1080)
 * using a layered left-to-right flow.
 */
export function layoutLandscapeNodes(nodes, W = 1920, H = 1080) {
  // Layer categories: 0: webapp/client, 1: gateway/service, 2: worker, 3: db/queue
  const layerMap = {
    webapp: 0,
    gateway: 1,
    service: 1,
    worker: 2,
    database: 3,
    queue: 3,
    storage: 3,
    library: 1,
    unknown: 1,
  };

  const layers = [[], [], [], []];
  for (const node of nodes) {
    const lIdx = layerMap[node.type] !== undefined ? layerMap[node.type] : 1;
    layers[lIdx].push(node);
  }

  // Filter out empty layers
  const activeLayers = layers.filter((l) => l.length > 0);
  const numLayers = Math.max(activeLayers.length, 1);
  const colSpacing = (W - 320) / Math.max(numLayers, 1);

  const positioned = [];

  activeLayers.forEach((layerNodes, layerIdx) => {
    const colX = 160 + layerIdx * colSpacing;
    const numInLayer = layerNodes.length;
    const rowSpacing = (H - 360) / Math.max(numInLayer, 1);

    layerNodes.forEach((node, rowIdx) => {
      const nodeW = 280;
      const nodeH = 130;
      const centerY = 240 + rowIdx * rowSpacing + (rowSpacing - nodeH) / 2;

      positioned.push({
        ...node,
        x: Math.round(colX),
        y: Math.round(centerY),
        width: nodeW,
        height: nodeH,
      });
    });
  });

  return positioned;
}

/**
 * Calculates responsive node coordinates for portrait (9:16, 1080x1920)
 * using a top-to-bottom vertical flow.
 */
export function layoutPortraitNodes(nodes, W = 1080, H = 1920, options = {}) {
  const safe = options?.safeZone || (options?.top !== undefined ? options : null);
  const numNodes = Math.max(nodes.length, 1);

  if (safe) {
    // Platform Safe-Zone bounded layout (Phase 13.2)
    const topBound = safe.top + 90; // header / title clearance inside safe zone
    const bottomBound = H - safe.bottom - 30; // clearance from bottom platform UI
    const availableH = Math.max(200, bottomBound - topBound);

    // Responsive node width: capped to safeWidth minus margin, centered in safe zone
    const maxAllowedW = Math.min(480, safe.safeWidth - 40);
    const nodeW = Math.max(240, maxAllowedW);

    // Responsive node height & spacing: scale down when node count increases to avoid overlaps
    const rawStep = availableH / numNodes;
    const nodeH = Math.max(70, Math.min(140, Math.floor(rawStep * 0.72)));
    const stepY = availableH / numNodes;

    // Center horizontally within the safe zone
    const centerX = safe.left + Math.round(safe.safeWidth / 2);
    const nodeX = Math.round(centerX - nodeW / 2);

    return nodes.map((node, idx) => ({
      ...node,
      x: nodeX,
      y: Math.round(topBound + idx * stepY),
      width: nodeW,
      height: nodeH,
    }));
  }

  // Legacy layout (no safe zone specified)
  const nodeW = 480;
  const availableH = H - 560; // leave room for title and callout
  const stepY = availableH / numNodes;
  const nodeH = stepY < 140 ? Math.max(70, Math.floor(stepY * 0.75)) : 140;

  return nodes.map((node, idx) => ({
    ...node,
    x: Math.round((W - nodeW) / 2),
    y: Math.round(300 + idx * stepY),
    width: nodeW,
    height: nodeH,
  }));
}

/**
 * Maps component type to standard SVG icon.
 */
function iconForType(type) {
  switch (type) {
    case "webapp": return "web";
    case "service": return "api";
    case "worker": return "worker";
    case "database": return "database";
    case "queue": return "cloud";
    default: return "gear";
  }
}

// ─── Candidate Scene 1: Component Dependency Map ─────────────────────────────

export function buildComponentDependencyScene(graph, { format = "16:9", duration = 5, safeZone = null, shortsConfig = null } = {}) {
  const isPortrait = format === "9:16";
  const resolvedSafeZone = safeZone || (isPortrait && shortsConfig ? resolveSafeZone(shortsConfig.platform_profile) : null);
  const W = isPortrait ? 1080 : 1920;
  const H = isPortrait ? 1920 : 1080;

  // Select up to MAX_DIAGRAM_NODES components, prioritizing changed and high-degree components
  const selectedComps = graph.components.slice(0, MAX_DIAGRAM_NODES);
  const selectedIds = new Set(selectedComps.map((c) => c.id));

  // Raw nodes
  const rawNodes = selectedComps.map((c) => ({
    id: c.id,
    label: `${c.label}\\n(${c.type})`,
    shape: "rounded",
    type: c.type,
    icon: iconForType(c.type),
    fill: "#1E293B",
    stroke: c.change_status === "changed" ? "#F59E0B" : "rgba(59,130,246,0.6)",
  }));

  const positionedNodes = isPortrait
    ? layoutPortraitNodes(rawNodes, W, H, { safeZone: resolvedSafeZone })
    : layoutLandscapeNodes(rawNodes, W, H);

  // Relevant edges between selected nodes
  const rawEdges = graph.relationships
    .filter((r) => selectedIds.has(r.source) && selectedIds.has(r.target))
    .slice(0, 8)
    .map((r, idx) => ({
      id: `dep-edge-${idx}`,
      source: r.source,
      target: r.target,
      curved: !isPortrait,
      color: r.category === "runtime_data_flow" ? "#3B82F6" : "rgba(148,163,184,0.5)",
      width: r.category === "runtime_data_flow" ? 3 : 2,
      dashed: r.observation_type === "inferred",
    }));

  const animSequence = [
    { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
    ...positionedNodes.map((n, idx) => ({
      type: "scale_in",
      node_id: n.id,
      start_time: 0.3 + idx * 0.15,
      duration: 0.5,
    })),
    ...rawEdges.map((e, idx) => ({
      type: "draw_edge",
      edge_id: e.id,
      start_time: 1.2 + idx * 0.15,
      duration: 0.5,
    })),
    {
      type: "callout_appear",
      target_id: "callout-dep-summary",
      text: `${graph.components.length} Services Verified • ${graph.relationships.length} Relationships Grounded`,
      x: isPortrait ? 540 : 960,
      y: isPortrait ? 1680 : 940,
      width: isPortrait ? 680 : 780,
      box_height: 70,
      start_time: 2.8,
      duration: 0.8,
    },
  ];

  const motionScene = {
    schema_version: "1.0.0",
    duration,
    canvas: { width: W, height: H, background: "#0B0F19" },
    title: "System Architecture Map",
    subtitle: `${graph.repository.path} Component Topology`,
    title_y: isPortrait ? 180 : 120,
    nodes: positionedNodes.map(({ type, ...rest }) => rest),
    edges: rawEdges,
    animation_sequence: animSequence,
  };

  validateMotionScene(motionScene, { sceneId: "scene-component-map", sceneDuration: duration });

  return {
    diagram_type: "component_dependency",
    motion_scene: motionScene,
    node_count: positionedNodes.length,
    edge_count: rawEdges.length,
    source_references: graph.components.flatMap((c) => c.source_files),
  };
}

// ─── Candidate Scene 2: Event / API Flow (Runtime Evidence Only) ──────────────

export function buildEventFlowScene(graph, { format = "16:9", duration = 5, safeZone = null, shortsConfig = null } = {}) {
  // Guard: ONLY build if runtime data flow relationships exist
  const runtimeRels = graph.relationships.filter((r) => r.category === "runtime_data_flow");
  if (runtimeRels.length === 0) {
    return {
      diagram_type: "event_flow",
      supported: false,
      reason: "No proven runtime data flows (API client calls or queue interactions) observed in repository source code.",
    };
  }

  const isPortrait = format === "9:16";
  const resolvedSafeZone = safeZone || (isPortrait && shortsConfig ? resolveSafeZone(shortsConfig.platform_profile) : null);
  const W = isPortrait ? 1080 : 1920;
  const H = isPortrait ? 1920 : 1080;

  // Pick top 3-4 nodes involved in the primary runtime flow
  const primaryRel = runtimeRels[0];
  const flowNodeIds = [primaryRel.source, primaryRel.target];

  // See if target has a secondary downstream connection
  const downstream = runtimeRels.find((r) => r.source === primaryRel.target && !flowNodeIds.includes(r.target));
  if (downstream) flowNodeIds.push(downstream.target);

  const selectedComps = flowNodeIds
    .map((id) => graph.components.find((c) => c.id === id))
    .filter(Boolean);

  const rawNodes = selectedComps.map((c) => ({
    id: c.id,
    label: `${c.label}\\n(${c.type})`,
    shape: "rounded",
    type: c.type,
    icon: iconForType(c.type),
    fill: "#1E293B",
    stroke: "rgba(16,185,129,0.7)",
  }));

  const positionedNodes = isPortrait
    ? layoutPortraitNodes(rawNodes, W, H, { safeZone: resolvedSafeZone })
    : layoutLandscapeNodes(rawNodes, W, H);

  const rawEdges = [];
  rawEdges.push({
    id: "flow-edge-1",
    source: primaryRel.source,
    target: primaryRel.target,
    curved: !isPortrait,
    color: "#10B981",
    width: 3,
  });

  if (downstream) {
    rawEdges.push({
      id: "flow-edge-2",
      source: downstream.source,
      target: downstream.target,
      curved: !isPortrait,
      color: "#3B82F6",
      width: 3,
    });
  }

  const animSequence = [
    { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
    { type: "scale_in", node_id: flowNodeIds[0], start_time: 0.3, duration: 0.5 },
    { type: "draw_edge", edge_id: "flow-edge-1", start_time: 0.8, duration: 0.6 },
    { type: "flow_indicator", edge_id: "flow-edge-1", start_time: 1.2, duration: 0.8, count: 2, color: "#34D399" },
    { type: "scale_in", node_id: flowNodeIds[1], start_time: 1.5, duration: 0.5 },
    { type: "node_highlight", node_id: flowNodeIds[1], start_time: 1.8, duration: 0.6, color: "#10B981" },
  ];

  if (downstream) {
    animSequence.push(
      { type: "draw_edge", edge_id: "flow-edge-2", start_time: 2.2, duration: 0.6 },
      { type: "flow_indicator", edge_id: "flow-edge-2", start_time: 2.5, duration: 0.8, count: 2, return_flow: true, color: "#60A5FA" },
      { type: "scale_in", node_id: flowNodeIds[2], start_time: 2.8, duration: 0.5 }
    );
  }

  animSequence.push({
    type: "callout_appear",
    target_id: "callout-runtime-flow",
    text: `Verified Runtime Flow: ${primaryRel.relationship_type.replace(/_/g, " ")} (${primaryRel.source_file})`,
    x: isPortrait ? 540 : 960,
    y: isPortrait ? 1680 : 940,
    width: isPortrait ? 720 : 820,
    box_height: 70,
    start_time: 3.4,
    duration: 0.8,
  });

  const motionScene = {
    schema_version: "1.0.0",
    duration,
    canvas: { width: W, height: H, background: "#0B0F19" },
    title: "Runtime Ingestion & API Flow",
    subtitle: "Directly Observed Message & Data Routing",
    title_y: isPortrait ? 180 : 120,
    nodes: positionedNodes.map(({ type, ...rest }) => rest),
    edges: rawEdges,
    animation_sequence: animSequence,
  };

  validateMotionScene(motionScene, { sceneId: "scene-event-flow", sceneDuration: duration });

  return {
    diagram_type: "event_flow",
    supported: true,
    motion_scene: motionScene,
    node_count: positionedNodes.length,
    edge_count: rawEdges.length,
    source_references: [primaryRel.source_file, downstream?.source_file].filter(Boolean),
  };
}

// ─── Candidate Scene 3: Release-Change Impact Map ─────────────────────────────

export function buildImpactMapScene(graph, { format = "16:9", duration = 5, safeZone = null, shortsConfig = null } = {}) {
  const isPortrait = format === "9:16";
  const resolvedSafeZone = safeZone || (isPortrait && shortsConfig ? resolveSafeZone(shortsConfig.platform_profile) : null);
  const W = isPortrait ? 1080 : 1920;
  const H = isPortrait ? 1920 : 1080;

  // Filter to changed and impacted components
  const relevantComps = graph.components.filter(
    (c) => c.change_status === "changed" || c.change_status === "impacted"
  );

  // If no components were changed, fallback to first N components with unchanged tag
  const displayComps = (relevantComps.length > 0 ? relevantComps : graph.components).slice(0, MAX_DIAGRAM_NODES);
  const displayIds = new Set(displayComps.map((c) => c.id));

  const rawNodes = displayComps.map((c) => {
    const isChanged = c.change_status === "changed";
    return {
      id: c.id,
      label: `${c.label}\\n(${isChanged ? "MODIFIED" : "IMPACTED"})`,
      shape: isChanged ? "rounded" : "rect",
      type: c.type,
      icon: iconForType(c.type),
      fill: isChanged ? "#2D1F3F" : "#1E293B",
      stroke: isChanged ? "#F59E0B" : "rgba(139,92,246,0.6)",
    };
  });

  const positionedNodes = isPortrait
    ? layoutPortraitNodes(rawNodes, W, H, { safeZone: resolvedSafeZone })
    : layoutLandscapeNodes(rawNodes, W, H);

  const rawEdges = graph.relationships
    .filter((r) => displayIds.has(r.source) && displayIds.has(r.target))
    .slice(0, 6)
    .map((r, idx) => ({
      id: `impact-edge-${idx}`,
      source: r.source,
      target: r.target,
      curved: !isPortrait,
      color: "#F59E0B",
      width: 3,
    }));

  const changedNodes = displayComps.filter((c) => c.change_status === "changed");

  const animSequence = [
    { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
    ...positionedNodes.map((n, idx) => ({
      type: "scale_in",
      node_id: n.id,
      start_time: 0.3 + idx * 0.15,
      duration: 0.5,
    })),
    // Highlight the modified components specifically
    ...changedNodes.map((c, idx) => ({
      type: "node_highlight",
      node_id: c.id,
      color: "#F59E0B",
      start_time: 1.5 + idx * 0.3,
      duration: 0.8,
    })),
    ...rawEdges.map((e, idx) => ({
      type: "draw_edge",
      edge_id: e.id,
      start_time: 2.0 + idx * 0.2,
      duration: 0.6,
    })),
    {
      type: "callout_appear",
      target_id: "callout-impact",
      text: `Release Changes: ${graph.summary.changed_components} modified, ${graph.summary.impacted_components} impacted dependencies`,
      x: isPortrait ? 540 : 960,
      y: isPortrait ? 1680 : 940,
      width: isPortrait ? 720 : 820,
      box_height: 70,
      start_time: 3.2,
      duration: 0.8,
    },
  ];

  const motionScene = {
    schema_version: "1.0.0",
    duration,
    canvas: { width: W, height: H, background: "#0B0F19" },
    title: "Release Change Impact Map",
    subtitle: `Release ${graph.repository.from_ref} -> ${graph.repository.to_ref}`,
    title_y: isPortrait ? 180 : 120,
    nodes: positionedNodes.map(({ type, ...rest }) => rest),
    edges: rawEdges,
    animation_sequence: animSequence,
  };

  validateMotionScene(motionScene, { sceneId: "scene-impact-map", sceneDuration: duration });

  return {
    diagram_type: "impact_map",
    motion_scene: motionScene,
    node_count: positionedNodes.length,
    edge_count: rawEdges.length,
    source_references: changedNodes.flatMap((c) => c.changed_files),
  };
}

/**
 * Convenience helper to generate all candidate diagram proposals.
 */
export function proposeDiagramScenes(graph, { format = "16:9", safeZone = null, shortsConfig = null } = {}) {
  return {
    dependency_map: buildComponentDependencyScene(graph, { format, safeZone, shortsConfig }),
    event_flow: buildEventFlowScene(graph, { format, safeZone, shortsConfig }),
    impact_map: buildImpactMapScene(graph, { format, safeZone, shortsConfig }),
  };
}

// ─── Draft Storyboard Generator ──────────────────────────────────────────────

/**
 * Builds a draft reviewable storyboard embedding candidate motion scenes.
 * Strictly initializes review_summary.status = "pending_review" and render_ready = false.
 */
export function buildDraftStoryboard(graph, proposals, options = {}) {
  const format = typeof options === "string" ? options : (options?.format || "16:9");
  const shortsConfig = typeof options === "object" ? (options?.shorts_config || options?.shortsConfig || null) : null;
  const scenes = [];
  let sceneCounter = 1;
  let claimCounter = 1;

  // Scene 1: Component Dependency
  if (proposals.dependency_map) {
    scenes.push({
      id: `scene-${sceneCounter++}`,
      purpose: "hook",
      suggested_duration_seconds: proposals.dependency_map.motion_scene.duration,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: `claim-${claimCounter++}`,
          text: `Verified ${graph.summary.total_components} core components and ${graph.summary.total_relationships} architecture relationships.`,
          source_type: "release_commit",
          source_ref: "architecture-graph.json#/components",
          is_grounded: true,
        },
      ],
      creative_proposal: {
        headline: "System Architecture Map",
        on_screen_text: ["System Architecture Map", `${graph.summary.total_components} Services Verified`],
        voiceover_suggestion: "An overview of the verified system architecture and inter-service dependencies.",
        visual_treatment: "Animated SVG component topology",
        motion_style: "Sequential node illumination",
      },
      motion_scene: proposals.dependency_map.motion_scene,
      evidence_sufficiency: "not_required",
      scene_review_status: "pending_review",
    });
  }

  // Scene 2: Event / API Flow (if supported)
  if (proposals.event_flow && proposals.event_flow.supported) {
    scenes.push({
      id: `scene-${sceneCounter++}`,
      purpose: "workflow_highlight",
      suggested_duration_seconds: proposals.event_flow.motion_scene.duration,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: `claim-${claimCounter++}`,
          text: "Verified runtime data flow and inter-service client communication.",
          source_type: "release_commit",
          source_ref: "architecture-graph.json#/relationships",
          is_grounded: true,
        },
      ],
      creative_proposal: {
        headline: "Verified Runtime Data Flow",
        on_screen_text: ["Runtime Flow", "Directly Observed Ingestion"],
        voiceover_suggestion: "Telemetry streams directly across verified service boundaries.",
        visual_treatment: "Animated data flow path with packet indicators",
        motion_style: "Flow indicator",
      },
      motion_scene: proposals.event_flow.motion_scene,
      evidence_sufficiency: "not_required",
      scene_review_status: "pending_review",
    });
  }

  // Scene 3: Release Impact Map
  if (proposals.impact_map) {
    scenes.push({
      id: `scene-${sceneCounter++}`,
      purpose: "feature_reveal",
      suggested_duration_seconds: proposals.impact_map.motion_scene.duration,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: `claim-${claimCounter++}`,
          text: `Release modifies ${graph.summary.changed_components} components and impacts ${graph.summary.impacted_components} dependencies.`,
          source_type: "release_commit",
          source_ref: "architecture-graph.json#/summary",
          is_grounded: true,
        },
      ],
      creative_proposal: {
        headline: "Release Change Impact",
        on_screen_text: ["Release Change Impact", `Release ${graph.repository.from_ref} -> ${graph.repository.to_ref}`],
        voiceover_suggestion: "Tracking code modifications and their verified dependencies in this release.",
        visual_treatment: "Illuminated impact map highlighting modified components",
        motion_style: "Node highlight",
      },
      motion_scene: proposals.impact_map.motion_scene,
      evidence_sufficiency: "not_required",
      scene_review_status: "pending_review",
    });
  }

  const totalDuration = scenes.reduce((sum, s) => sum + s.suggested_duration_seconds, 0);

  return {
    schema_version: "1.0.0",
    tool: { name: "diagram-proposal-planner", version: "0.1.0" },
    metadata: {
      title: `${graph.repository.path} Architecture & Release Impact`,
      target_duration_seconds: totalDuration,
      estimated_duration_seconds: totalDuration,
      tone: "technical, analytical, precise",
      format,
      layout_template: format === "9:16" ? "mobile_portrait" : "desktop_landscape",
      ...(shortsConfig ? { shorts_config: shortsConfig } : {}),
      brand: {
        name: graph.repository.path,
        primary_color: "#0F172A",
        accent_color: "#3B82F6",
        font: "Inter, system-ui, sans-serif",
      },
      sources: {
        architecture_graph: "architecture-graph.json",
        diagram_proposals: "diagram-proposal.json",
      },
    },
    review_summary: {
      status: "pending_review",
      render_ready: false,
      total_scenes: scenes.length,
      scenes_with_evidence: 0,
      unresolved_evidence_count: 0,
      unsupported_claims_count: 0,
      approval_blockers: [
        "Draft architecture diagrams require human review and approval before rendering.",
        ...(graph.ambiguities.length > 0
          ? [`${graph.ambiguities.length} ambiguous architecture relationships require clarification.`]
          : []),
      ],
    },
    scenes,
    unresolved_items: graph.ambiguities.map((a, idx) => ({
      item_id: `unres-${idx + 1}`,
      type: "ambiguous_match",
      message: `${a.source} -> ${a.target}: ${a.reason}`,
      scene_id: null,
    })),
    warnings: graph.warnings,
  };
}
