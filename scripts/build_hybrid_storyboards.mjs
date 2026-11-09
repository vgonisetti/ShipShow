import fs from "node:fs";
import path from "node:path";

const outDir = path.resolve("validation_run/phase_10_1");
fs.mkdirSync(outDir, { recursive: true });

// Evidence hashes from generated images
const HASH_DASH = "62aa4efafbc7df8796c5a9434ce920abde9e9a0615a75a1a569eee42f6a4e3bd";
const HASH_TELEM = "b842e2e8bd47b37a81e98366c916b4e9f07df37940981c404777f6182cc30170";
const HASH_MOB_DASH = "bb8c84473de6d691e2ea5be695852eec8a989ca53f45955ca03aa8a37f99c21b";
const HASH_MOB_TELEM = "f4404e3af2f90bbb4b441df6b2ec8fb36924b6fc598a260d58d27976e33e6e66";

// ─── 1. Landscape Storyboard (16:9) ──────────────────────────────────────────
const landscapeStoryboard = {
  schema_version: "1.0.0",
  tool: { name: "storyboard-planner", version: "0.1.0" },
  metadata: {
    title: "CloudPulse Hybrid Platform Showcase",
    target_duration_seconds: 22,
    estimated_duration_seconds: 22,
    tone: "technical, confident, premium",
    format: "16:9",
    layout_template: "browser_window",
    brand: {
      name: "CloudPulse",
      primary_color: "#0F172A",
      accent_color: "#3B82F6",
      font: "Inter, system-ui, sans-serif"
    }
  },
  review_summary: {
    status: "approved",
    render_ready: true,
    total_scenes: 5,
    scenes_with_evidence: 2,
    unresolved_evidence_count: 0,
    unsupported_claims_count: 0,
    approval_blockers: []
  },
  scenes: [
    // Scene 1: Genuine Product Screenshot in Browser Window
    {
      id: "scene-1",
      purpose: "hook",
      suggested_duration_seconds: 4,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-1",
          path: "cloudpulse_cluster_dashboard.png",
          sha256: HASH_DASH,
          relation_type: "explicit_match"
        }
      ],
      related_features: [],
      claims: [
        {
          claim_id: "claim-1",
          text: "Real-time cluster telemetry across 128 active nodes",
          source_type: "user_brief",
          source_ref: "brief.metrics",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "CloudPulse Fleet Intelligence",
        on_screen_text: ["CloudPulse Fleet Intelligence", "128 Active Cluster Nodes"],
        voiceover_suggestion: "CloudPulse delivers real-time telemetry across distributed cloud clusters.",
        visual_treatment: "Browser window dashboard overview",
        motion_style: "drift"
      },
      presentation: {
        layout_template: "browser_window",
        browser_title: "CloudPulse Console — Cluster Fleet (prod-us-east-1)",
        motion: { type: "drift" }
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    // Scene 2: Animated SVG Architecture Diagram
    {
      id: "scene-2",
      purpose: "feature_proof",
      suggested_duration_seconds: 5,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-2",
          text: "Sub-15 millisecond telemetry ingestion flow",
          source_type: "user_brief",
          source_ref: "brief.architecture",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Low-Latency Ingestion Pipeline",
        on_screen_text: ["Low-Latency Pipeline", "Sub-15ms Ingestion Flow"],
        voiceover_suggestion: "Telemetry streams from distributed proxies into the Kafka ingestion backbone.",
        visual_treatment: "Animated architecture diagram showing proxy to pipeline data flow",
        motion_style: "Sequential node illumination with animated packet indicators"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 5,
        canvas: { width: 1920, height: 1080, background: "#0B0F19" },
        title: "Telemetry Ingestion Pipeline",
        subtitle: "Edge Proxies to Distributed Event Backbone",
        title_y: 140,
        nodes: [
          {
            id: "node-proxy",
            label: "Envoy Proxies\\n(128 nodes)",
            shape: "rounded",
            icon: "web",
            x: 240, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(59,130,246,0.6)"
          },
          {
            id: "node-stream",
            label: "Kafka Pipeline\\n(Stream Backbone)",
            shape: "rounded",
            icon: "api",
            x: 820, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(16,185,129,0.6)"
          },
          {
            id: "node-db",
            label: "Distributed TSDB\\n(Cluster Store)",
            shape: "rounded",
            icon: "db",
            x: 1400, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(139,92,246,0.6)"
          }
        ],
        edges: [
          { id: "edge-1", source: "node-proxy", target: "node-stream", curved: true, color: "#3B82F6", width: 3 },
          { id: "edge-2", source: "node-stream", target: "node-db", curved: true, color: "#10B981", width: 3 }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
          { type: "scale_in", node_id: "node-proxy", start_time: 0.3, duration: 0.5 },
          { type: "draw_edge", edge_id: "edge-1", start_time: 0.8, duration: 0.6 },
          { type: "flow_indicator", edge_id: "edge-1", start_time: 1.2, duration: 0.8, count: 2, color: "#60A5FA" },
          { type: "scale_in", node_id: "node-stream", start_time: 1.5, duration: 0.5 },
          { type: "node_highlight", node_id: "node-stream", start_time: 1.8, duration: 0.6, color: "#10B981" },
          { type: "draw_edge", edge_id: "edge-2", start_time: 2.2, duration: 0.6 },
          { type: "flow_indicator", edge_id: "edge-2", start_time: 2.5, duration: 0.8, count: 2, return_flow: true, color: "#34D399" },
          { type: "scale_in", node_id: "node-db", start_time: 2.8, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-latency",
            text: "P99 Telemetry Pipeline Latency: 14.2 ms",
            x: 960, y: 880, width: 720, box_height: 70,
            start_time: 3.4, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    // Scene 3: Genuine Product Evidence (Telemetry Metrics Stream)
    {
      id: "scene-3",
      purpose: "feature_proof",
      suggested_duration_seconds: 4,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-2",
          path: "cloudpulse_telemetry_metrics.png",
          sha256: HASH_TELEM,
          relation_type: "explicit_match"
        }
      ],
      related_features: [],
      claims: [
        {
          claim_id: "claim-3",
          text: "Zero-packet-drop sustained ingestion at 450,000 events per second",
          source_type: "user_brief",
          source_ref: "brief.throughput",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "High-Throughput Telemetry Stream",
        on_screen_text: ["High-Throughput Stream", "450k Events per Second"],
        voiceover_suggestion: "Real-time analytics verify sustained throughput of 450,000 events per second.",
        visual_treatment: "Browser window ingestion stream telemetry",
        motion_style: "drift"
      },
      presentation: {
        layout_template: "browser_window",
        browser_title: "CloudPulse Console — Telemetry Stream & Metrics",
        motion: { type: "drift" }
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    // Scene 4: Second Animated Workflow Scene (Incident Remediation Cascade)
    {
      id: "scene-4",
      purpose: "feature_proof",
      suggested_duration_seconds: 5,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-4",
          text: "Automated anomaly detection and instant incident routing",
          source_type: "user_brief",
          source_ref: "brief.remediation",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Automated Remediation Workflow",
        on_screen_text: ["Automated Remediation", "Instant Incident Routing"],
        voiceover_suggestion: "When anomalies occur, CloudPulse detects the drift and triggers automated mitigation.",
        visual_treatment: "Animated workflow diagram showing anomaly detection cascade",
        motion_style: "Sequential flow"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 5,
        canvas: { width: 1920, height: 1080, background: "#0B0F19" },
        title: "Automated Incident Remediation",
        subtitle: "Real-Time Anomaly Detection & Mitigation",
        title_y: 140,
        nodes: [
          {
            id: "wf-source",
            label: "Ingestion Stream\\n(Event Hub)",
            shape: "rounded",
            icon: "code",
            x: 240, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(59,130,246,0.6)"
          },
          {
            id: "wf-engine",
            label: "Detection Engine\\n(Zero Drift)",
            shape: "rounded",
            icon: "shield",
            x: 820, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(139,92,246,0.6)"
          },
          {
            id: "wf-action",
            label: "Auto-Remediation\\n(Instant Dispatch)",
            shape: "rounded",
            icon: "check",
            x: 1400, y: 440, width: 280, height: 140,
            fill: "#1E293B", stroke: "rgba(16,185,129,0.6)"
          }
        ],
        edges: [
          { id: "wf-edge-1", source: "wf-source", target: "wf-engine", curved: true, color: "#8B5CF6", width: 3 },
          { id: "wf-edge-2", source: "wf-engine", target: "wf-action", curved: true, color: "#10B981", width: 3 }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
          { type: "scale_in", node_id: "wf-source", start_time: 0.3, duration: 0.5 },
          { type: "draw_edge", edge_id: "wf-edge-1", start_time: 0.8, duration: 0.6 },
          { type: "flow_indicator", edge_id: "wf-edge-1", start_time: 1.2, duration: 0.8, count: 2, color: "#A78BFA" },
          { type: "scale_in", node_id: "wf-engine", start_time: 1.5, duration: 0.5 },
          { type: "node_highlight", node_id: "wf-engine", start_time: 1.8, duration: 0.6, color: "#A78BFA" },
          { type: "draw_edge", edge_id: "wf-edge-2", start_time: 2.2, duration: 0.6 },
          { type: "flow_indicator", edge_id: "wf-edge-2", start_time: 2.5, duration: 0.8, count: 2, color: "#34D399" },
          { type: "scale_in", node_id: "wf-action", start_time: 2.8, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-remediation",
            text: "Zero Downtime Automated Incident Mitigation",
            x: 960, y: 880, width: 720, box_height: 70,
            start_time: 3.4, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    // Scene 5: Closing CTA Scene (Animated Brand & Value Pillars)
    {
      id: "scene-5",
      purpose: "cta",
      suggested_duration_seconds: 4,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-5",
          text: "CloudPulse platform deployment and enterprise availability",
          source_type: "user_brief",
          source_ref: "brief.cta",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Deploy CloudPulse Today",
        on_screen_text: ["Deploy CloudPulse Today", "cloudpulse.io"],
        voiceover_suggestion: "Deploy CloudPulse today and transform cloud observability.",
        visual_treatment: "Closing brand callout and key feature badges",
        motion_style: "Brand reveal"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 4,
        canvas: { width: 1920, height: 1080, background: "#0B0F19" },
        title: "CloudPulse",
        subtitle: "Intelligent Cloud Infrastructure at Scale",
        title_y: 380,
        nodes: [
          {
            id: "pill-1",
            label: "Zero Setup Overhead",
            shape: "pill",
            x: 480, y: 560, width: 280, height: 56,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(59,130,246,0.5)",
            font_size: 20, label_color: "#E2E8F0"
          },
          {
            id: "pill-2",
            label: "Sub-20ms Telemetry",
            shape: "pill",
            x: 820, y: 560, width: 280, height: 56,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(16,185,129,0.5)",
            font_size: 20, label_color: "#E2E8F0"
          },
          {
            id: "pill-3",
            label: "Enterprise Ready",
            shape: "pill",
            x: 1160, y: 560, width: 280, height: 56,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(139,92,246,0.5)",
            font_size: 20, label_color: "#E2E8F0"
          }
        ],
        edges: [],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.8, easing: "ease-out" },
          { type: "fade_in", node_id: "pill-1", start_time: 0.6, duration: 0.5 },
          { type: "fade_in", node_id: "pill-2", start_time: 0.9, duration: 0.5 },
          { type: "fade_in", node_id: "pill-3", start_time: 1.2, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-cta",
            text: "Visit cloudpulse.io to get started",
            x: 960, y: 800, width: 640, box_height: 70,
            start_time: 1.8, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    }
  ],
  unresolved_items: [],
  warnings: []
};

// ─── 2. Portrait Storyboard (9:16) ───────────────────────────────────────────
const portraitStoryboard = {
  schema_version: "1.0.0",
  tool: { name: "storyboard-planner", version: "0.1.0" },
  metadata: {
    title: "CloudPulse Hybrid Platform Showcase (Portrait)",
    target_duration_seconds: 22,
    estimated_duration_seconds: 22,
    tone: "technical, confident, mobile-first",
    format: "9:16",
    layout_template: "mobile_portrait",
    brand: {
      name: "CloudPulse",
      primary_color: "#0F172A",
      accent_color: "#3B82F6",
      font: "Inter, system-ui, sans-serif"
    }
  },
  review_summary: {
    status: "approved",
    render_ready: true,
    total_scenes: 5,
    scenes_with_evidence: 2,
    unresolved_evidence_count: 0,
    unsupported_claims_count: 0,
    approval_blockers: []
  },
  scenes: [
    // Scene 1: Portrait Genuine Product Evidence
    {
      id: "scene-1",
      purpose: "hook",
      suggested_duration_seconds: 4,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-3",
          path: "cloudpulse_mobile_dashboard.png",
          sha256: HASH_MOB_DASH,
          relation_type: "explicit_match"
        }
      ],
      related_features: [],
      claims: [
        {
          claim_id: "claim-1",
          text: "Real-time cluster telemetry across 128 active nodes",
          source_type: "user_brief",
          source_ref: "brief.metrics",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "CloudPulse Mobile Intelligence",
        on_screen_text: ["CloudPulse Mobile", "128 Nodes Online"],
        voiceover_suggestion: "CloudPulse delivers real-time telemetry across distributed cloud clusters.",
        visual_treatment: "Mobile phone mockup cluster overview",
        motion_style: "drift"
      },
      presentation: {
        layout_template: "mobile_portrait",
        motion: { type: "drift" }
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    // Scene 2: Portrait Animated Architecture Diagram
    {
      id: "scene-2",
      purpose: "feature_proof",
      suggested_duration_seconds: 5,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-2",
          text: "Sub-15 millisecond telemetry ingestion flow",
          source_type: "user_brief",
          source_ref: "brief.architecture",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Low-Latency Ingestion Pipeline",
        on_screen_text: ["Ingestion Pipeline", "Sub-15ms Flow"],
        voiceover_suggestion: "Telemetry streams from distributed proxies into the Kafka ingestion backbone.",
        visual_treatment: "Portrait animated architecture diagram",
        motion_style: "Sequential flow"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 5,
        canvas: { width: 1080, height: 1920, background: "#0B0F19" },
        title: "Telemetry Ingestion",
        subtitle: "Edge Proxies to Distributed Event Backbone",
        title_y: 280,
        nodes: [
          {
            id: "node-proxy",
            label: "Envoy Edge Proxies\\n(128 nodes)",
            shape: "rounded",
            icon: "web",
            x: 290, y: 560, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(59,130,246,0.6)"
          },
          {
            id: "node-stream",
            label: "Kafka Pipeline\\n(Stream Backbone)",
            shape: "rounded",
            icon: "api",
            x: 290, y: 880, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(16,185,129,0.6)"
          },
          {
            id: "node-db",
            label: "Distributed TSDB\\n(Cluster Store)",
            shape: "rounded",
            icon: "db",
            x: 290, y: 1200, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(139,92,246,0.6)"
          }
        ],
        edges: [
          { id: "edge-1", source: "node-proxy", target: "node-stream", curved: false, color: "#3B82F6", width: 4 },
          { id: "edge-2", source: "node-stream", target: "node-db", curved: false, color: "#10B981", width: 4 }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
          { type: "scale_in", node_id: "node-proxy", start_time: 0.3, duration: 0.5 },
          { type: "draw_edge", edge_id: "edge-1", start_time: 0.8, duration: 0.6 },
          { type: "flow_indicator", edge_id: "edge-1", start_time: 1.2, duration: 0.8, count: 2, color: "#60A5FA" },
          { type: "scale_in", node_id: "node-stream", start_time: 1.5, duration: 0.5 },
          { type: "node_highlight", node_id: "node-stream", start_time: 1.8, duration: 0.6, color: "#10B981" },
          { type: "draw_edge", edge_id: "edge-2", start_time: 2.2, duration: 0.6 },
          { type: "flow_indicator", edge_id: "edge-2", start_time: 2.5, duration: 0.8, count: 2, return_flow: true, color: "#34D399" },
          { type: "scale_in", node_id: "node-db", start_time: 2.8, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-latency",
            text: "P99 Telemetry Latency: 14.2 ms",
            x: 540, y: 1560, width: 700, box_height: 80,
            start_time: 3.4, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    // Scene 3: Portrait Genuine Product Evidence (Telemetry Metrics)
    {
      id: "scene-3",
      purpose: "feature_proof",
      suggested_duration_seconds: 4,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-4",
          path: "cloudpulse_mobile_telemetry.png",
          sha256: HASH_MOB_TELEM,
          relation_type: "explicit_match"
        }
      ],
      related_features: [],
      claims: [
        {
          claim_id: "claim-3",
          text: "Zero-packet-drop sustained ingestion at 450,000 events per second",
          source_type: "user_brief",
          source_ref: "brief.throughput",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "High-Throughput Telemetry Stream",
        on_screen_text: ["High-Throughput Stream", "450k Events / Sec"],
        voiceover_suggestion: "Real-time analytics verify sustained throughput of 450,000 events per second.",
        visual_treatment: "Mobile phone mockup telemetry stream",
        motion_style: "drift"
      },
      presentation: {
        layout_template: "mobile_portrait",
        motion: { type: "drift" }
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    // Scene 4: Portrait Animated Workflow Scene
    {
      id: "scene-4",
      purpose: "feature_proof",
      suggested_duration_seconds: 5,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-4",
          text: "Automated anomaly detection and instant incident routing",
          source_type: "user_brief",
          source_ref: "brief.remediation",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Automated Remediation Workflow",
        on_screen_text: ["Automated Remediation", "Instant Incident Routing"],
        voiceover_suggestion: "When anomalies occur, CloudPulse detects the drift and triggers automated mitigation.",
        visual_treatment: "Portrait workflow diagram showing anomaly detection cascade",
        motion_style: "Sequential flow"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 5,
        canvas: { width: 1080, height: 1920, background: "#0B0F19" },
        title: "Automated Remediation",
        subtitle: "Real-Time Anomaly Detection & Mitigation",
        title_y: 280,
        nodes: [
          {
            id: "wf-source",
            label: "Ingestion Stream\\n(Event Hub)",
            shape: "rounded",
            icon: "code",
            x: 290, y: 560, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(59,130,246,0.6)"
          },
          {
            id: "wf-engine",
            label: "Detection Engine\\n(Zero Drift)",
            shape: "rounded",
            icon: "shield",
            x: 290, y: 880, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(139,92,246,0.6)"
          },
          {
            id: "wf-action",
            label: "Auto-Remediation\\n(Instant Dispatch)",
            shape: "rounded",
            icon: "check",
            x: 290, y: 1200, width: 500, height: 160,
            fill: "#1E293B", stroke: "rgba(16,185,129,0.6)"
          }
        ],
        edges: [
          { id: "wf-edge-1", source: "wf-source", target: "wf-engine", curved: false, color: "#8B5CF6", width: 4 },
          { id: "wf-edge-2", source: "wf-engine", target: "wf-action", curved: false, color: "#10B981", width: 4 }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.6, easing: "ease-out" },
          { type: "scale_in", node_id: "wf-source", start_time: 0.3, duration: 0.5 },
          { type: "draw_edge", edge_id: "wf-edge-1", start_time: 0.8, duration: 0.6 },
          { type: "flow_indicator", edge_id: "wf-edge-1", start_time: 1.2, duration: 0.8, count: 2, color: "#A78BFA" },
          { type: "scale_in", node_id: "wf-engine", start_time: 1.5, duration: 0.5 },
          { type: "node_highlight", node_id: "wf-engine", start_time: 1.8, duration: 0.6, color: "#A78BFA" },
          { type: "draw_edge", edge_id: "wf-edge-2", start_time: 2.2, duration: 0.6 },
          { type: "flow_indicator", edge_id: "wf-edge-2", start_time: 2.5, duration: 0.8, count: 2, color: "#34D399" },
          { type: "scale_in", node_id: "wf-action", start_time: 2.8, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-remediation",
            text: "Zero Downtime Automated Incident Mitigation",
            x: 540, y: 1560, width: 700, box_height: 80,
            start_time: 3.4, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    // Scene 5: Portrait Closing CTA Scene
    {
      id: "scene-5",
      purpose: "cta",
      suggested_duration_seconds: 4,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-5",
          text: "CloudPulse platform deployment and enterprise availability",
          source_type: "user_brief",
          source_ref: "brief.cta",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Deploy CloudPulse Today",
        on_screen_text: ["Deploy CloudPulse Today", "cloudpulse.io"],
        voiceover_suggestion: "Deploy CloudPulse today and transform cloud observability.",
        visual_treatment: "Closing brand callout and key feature badges",
        motion_style: "Brand reveal"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 4,
        canvas: { width: 1080, height: 1920, background: "#0B0F19" },
        title: "CloudPulse",
        subtitle: "Intelligent Cloud Infrastructure at Scale",
        title_y: 600,
        nodes: [
          {
            id: "pill-1",
            label: "Zero Setup Overhead",
            shape: "pill",
            x: 340, y: 840, width: 400, height: 70,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(59,130,246,0.5)",
            font_size: 24, label_color: "#E2E8F0"
          },
          {
            id: "pill-2",
            label: "Sub-20ms Telemetry",
            shape: "pill",
            x: 340, y: 960, width: 400, height: 70,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(16,185,129,0.5)",
            font_size: 24, label_color: "#E2E8F0"
          },
          {
            id: "pill-3",
            label: "Enterprise Ready",
            shape: "pill",
            x: 340, y: 1080, width: 400, height: 70,
            fill: "rgba(30,41,59,0.9)", stroke: "rgba(139,92,246,0.5)",
            font_size: 24, label_color: "#E2E8F0"
          }
        ],
        edges: [],
        animation_sequence: [
          { type: "title_reveal", start_time: 0, duration: 0.8, easing: "ease-out" },
          { type: "fade_in", node_id: "pill-1", start_time: 0.6, duration: 0.5 },
          { type: "fade_in", node_id: "pill-2", start_time: 0.9, duration: 0.5 },
          { type: "fade_in", node_id: "pill-3", start_time: 1.2, duration: 0.5 },
          {
            type: "callout_appear",
            target_id: "callout-cta",
            text: "Visit cloudpulse.io to get started",
            x: 540, y: 1350, width: 680, box_height: 80,
            start_time: 1.8, duration: 0.8
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    }
  ],
  unresolved_items: [],
  warnings: []
};

const landPath = path.join(outDir, "cloudpulse-hybrid-storyboard-landscape.json");
const portPath = path.join(outDir, "cloudpulse-hybrid-storyboard-portrait.json");

fs.writeFileSync(landPath, JSON.stringify(landscapeStoryboard, null, 2));
fs.writeFileSync(portPath, JSON.stringify(portraitStoryboard, null, 2));

console.log(`Generated hybrid storyboards:
  - ${landPath}
  - ${portPath}`);
