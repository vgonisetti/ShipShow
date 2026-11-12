import { writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { deriveApprovalBlockers } from "../../scripts/common/utils.mjs";
import { validateMotionScene } from "../../scripts/render/motion-scene.mjs";
import { validateScenePresentation } from "../../scripts/render/presentation.mjs";

const storyboard = {
  schema_version: "1.0.0",
  tool: {
    name: "storyboard-planner",
    version: "0.1.0"
  },
  metadata: {
    title: "FIN OS Pro — Cinematic Feature Advertisement v6",
    target_duration_seconds: 30,
    estimated_duration_seconds: 30,
    tone: "cinematic, authoritative, energetic, modern-fintech",
    format: "9:16",
    brand: {
      name: "FIN OS Pro",
      primary_color: "#0B0F19",
      accent_color: "#3B82F6",
      font: "Outfit, Inter, system-ui, sans-serif"
    },
    layout_template: "mobile_portrait",
    timing_policy: "warn",
    sources: {
      release_analysis: "../release-analysis.json",
      evidence_manifest: "../evidence-manifest.json"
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
    {
      id: "scene-1",
      purpose: "hook",
      suggested_duration_seconds: 4,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-1",
          text: "Scattered financial transaction tags and cognitive overload in manual tracking",
          source_type: "user_brief",
          source_ref: "brief.hook",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "You track your money. But do you understand it?",
        on_screen_text: [
          "You track your money.",
          "But do you understand it?"
        ],
        voiceover_suggestion: "You track your money. But do you truly understand where it goes?",
        visual_treatment: "9:16 vertical motion scene with scattered transaction cards, alert pulses, and kinetic chaos converging into question",
        motion_style: "Dynamic staggered entrance with pulse alert highlights and callout reveal"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 4,
        canvas: {
          width: 1080,
          height: 1920,
          background: "#070A14"
        },
        theme: {
          background: "#070A14",
          surface: "#0F172A",
          surface2: "#1E293B",
          border: "rgba(239, 68, 68, 0.3)",
          text_primary: "#F8FAFC",
          text_secondary: "#94A3B8",
          accent: "#EF4444",
          accent2: "#F59E0B",
          accent3: "#3B82F6",
          node_fill: "#111827",
          node_stroke: "rgba(239, 68, 68, 0.5)",
          edge_stroke: "rgba(239, 68, 68, 0.45)",
          flow_fill: "#F87171",
          font_family: "Outfit, Inter, system-ui, sans-serif",
          font_size_title: 56,
          font_size_subtitle: 28,
          font_size_node_label: 24,
          font_size_callout: 26
        },
        title_y: 240,
        title_color: "#F8FAFC",
        nodes: [
          { id: "tag-groceries", label: "-$142.50 Groceries", shape: "pill", x: 120, y: 440, width: 380, height: 90 },
          { id: "tag-rent", label: "-$1,250 Rent", shape: "pill", x: 560, y: 520, width: 380, height: 90 },
          { id: "tag-budget", label: "⚠️ Over Budget!", shape: "rounded", x: 160, y: 720, width: 380, height: 100 },
          { id: "tag-volatile", label: "⚡ Cash Flow: Volatile", shape: "rounded", x: 520, y: 840, width: 440, height: 100 },
          { id: "tag-dining", label: "-$88.40 Dining", shape: "pill", x: 140, y: 1060, width: 360, height: 85 },
          { id: "tag-sub", label: "-$49.99 Subscription", shape: "pill", x: 560, y: 1160, width: 400, height: 85 },
          { id: "tag-outflow", label: "Uncategorized Outflows", shape: "rounded", x: 300, y: 1380, width: 480, height: 100 }
        ],
        edges: [
          { id: "e1-groc-budget", source: "tag-groceries", target: "tag-budget", curved: true, arrow: true },
          { id: "e2-rent-volatile", source: "tag-rent", target: "tag-volatile", curved: true, arrow: true },
          { id: "e3-budget-volatile", source: "tag-budget", target: "tag-volatile", curved: true, arrow: false },
          { id: "e4-dining-outflow", source: "tag-dining", target: "tag-outflow", curved: true, arrow: true },
          { id: "e5-sub-outflow", source: "tag-sub", target: "tag-outflow", curved: true, arrow: true }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0.1, duration: 0.8, easing: "spring" },
          { type: "fade_in", node_id: "tag-groceries", start_time: 0.3, duration: 0.4, easing: "ease-out" },
          { type: "fade_in", node_id: "tag-rent", start_time: 0.5, duration: 0.4, easing: "ease-out" },
          { type: "scale_in", node_id: "tag-budget", start_time: 0.8, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e1-groc-budget", start_time: 1.0, duration: 0.5, easing: "ease-out" },
          { type: "scale_in", node_id: "tag-volatile", start_time: 1.2, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e2-rent-volatile", start_time: 1.4, duration: 0.5, easing: "ease-out" },
          { type: "fade_in", node_id: "tag-dining", start_time: 1.6, duration: 0.4, easing: "ease-out" },
          { type: "fade_in", node_id: "tag-sub", start_time: 1.8, duration: 0.4, easing: "ease-out" },
          { type: "scale_in", node_id: "tag-outflow", start_time: 2.0, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e4-dining-outflow", start_time: 2.2, duration: 0.5, easing: "ease-out" },
          { type: "node_highlight", node_id: "tag-budget", start_time: 2.4, duration: 1.2, color: "#EF4444" },
          { type: "node_highlight", node_id: "tag-volatile", start_time: 2.5, duration: 1.2, color: "#F59E0B" },
          {
            type: "callout_appear",
            target_id: "callout-hook",
            text: "Tracking is not understanding.",
            start_time: 2.2,
            duration: 1.6,
            x: 540,
            y: 1680,
            width: 780,
            box_height: 90
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    {
      id: "scene-2",
      purpose: "feature_reveal",
      suggested_duration_seconds: 5,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-2",
          text: "FIN OS Pro financial operating system neural architecture and real-time clarity engine",
          source_type: "user_brief",
          source_ref: "brief.architecture",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Meet FIN OS Pro",
        on_screen_text: [
          "Meet FIN OS Pro",
          "The Financial Operating System • Raw Data to Clarity"
        ],
        voiceover_suggestion: "Meet FIN OS Pro. The operating system turning financial data into clarity.",
        visual_treatment: "Interconnected animated neural architecture converging multi-source transaction signals into structured financial intelligence",
        motion_style: "Converging multi-node flow indicators into central glowing neural hub"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 5,
        canvas: {
          width: 1080,
          height: 1920,
          background: "#080E1E"
        },
        theme: {
          background: "#080E1E",
          surface: "#0F1E38",
          surface2: "#1E293B",
          border: "rgba(59, 130, 246, 0.4)",
          text_primary: "#FFFFFF",
          text_secondary: "#94A3B8",
          accent: "#3B82F6",
          accent2: "#06B6D4",
          accent3: "#10B981",
          node_fill: "#112240",
          node_stroke: "rgba(59, 130, 246, 0.6)",
          edge_stroke: "rgba(59, 130, 246, 0.5)",
          flow_fill: "#38BDF8",
          font_family: "Outfit, Inter, system-ui, sans-serif",
          font_size_title: 60,
          font_size_subtitle: 28,
          font_size_node_label: 24,
          font_size_callout: 24
        },
        title_y: 230,
        title_color: "#FFFFFF",
        nodes: [
          { id: "brain-core", label: "FIN OS PRO CORE", shape: "rounded", x: 290, y: 880, width: 500, height: 140 },
          { id: "in-trans", label: "Transaction Streams", shape: "pill", x: 100, y: 470, width: 380, height: 85 },
          { id: "in-accounts", label: "Account Aggregations", shape: "pill", x: 600, y: 470, width: 380, height: 85 },
          { id: "proc-neural", label: "Neural Classifier", shape: "diamond", x: 440, y: 660, width: 200, height: 120 },
          { id: "out-trajectory", label: "Trajectory & Volatility", shape: "rounded", x: 100, y: 1180, width: 400, height: 95 },
          { id: "out-insights", label: "Executive Insights", shape: "rounded", x: 580, y: 1180, width: 400, height: 95 },
          { id: "out-decisions", label: "Autonomous Clarity", shape: "pill", x: 300, y: 1400, width: 480, height: 90 }
        ],
        edges: [
          { id: "e-in1-proc", source: "in-trans", target: "proc-neural", curved: true, arrow: true },
          { id: "e-in2-proc", source: "in-accounts", target: "proc-neural", curved: true, arrow: true },
          { id: "e-proc-core", source: "proc-neural", target: "brain-core", curved: false, arrow: true },
          { id: "e-core-out1", source: "brain-core", target: "out-trajectory", curved: true, arrow: true },
          { id: "e-core-out2", source: "brain-core", target: "out-insights", curved: true, arrow: true },
          { id: "e-out1-dec", source: "out-trajectory", target: "out-decisions", curved: true, arrow: true },
          { id: "e-out2-dec", source: "out-insights", target: "out-decisions", curved: true, arrow: true }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0.1, duration: 0.8, easing: "spring" },
          { type: "scale_in", node_id: "brain-core", start_time: 0.3, duration: 0.7, easing: "spring" },
          { type: "fade_in", node_id: "in-trans", start_time: 0.6, duration: 0.4, easing: "ease-out" },
          { type: "fade_in", node_id: "in-accounts", start_time: 0.8, duration: 0.4, easing: "ease-out" },
          { type: "scale_in", node_id: "proc-neural", start_time: 1.1, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e-in1-proc", start_time: 1.3, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-in2-proc", start_time: 1.4, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-proc-core", start_time: 1.7, duration: 0.5, easing: "ease-out" },
          { type: "flow_indicator", edge_id: "e-proc-core", start_time: 2.0, duration: 1.0, color: "#38BDF8", count: 2 },
          { type: "node_highlight", node_id: "brain-core", start_time: 2.1, duration: 1.8, color: "#3B82F6" },
          { type: "scale_in", node_id: "out-trajectory", start_time: 2.4, duration: 0.5, easing: "spring" },
          { type: "scale_in", node_id: "out-insights", start_time: 2.5, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e-core-out1", start_time: 2.7, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-core-out2", start_time: 2.8, duration: 0.5, easing: "ease-out" },
          { type: "scale_in", node_id: "out-decisions", start_time: 3.1, duration: 0.5, easing: "spring" },
          { type: "draw_edge", edge_id: "e-out1-dec", start_time: 3.3, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-out2-dec", start_time: 3.4, duration: 0.5, easing: "ease-out" },
          {
            type: "callout_appear",
            target_id: "callout-brain",
            text: "From raw transactions to autonomous clarity",
            start_time: 3.0,
            duration: 1.8,
            x: 540,
            y: 1680,
            width: 840,
            box_height: 90
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    },
    {
      id: "scene-3",
      purpose: "feature_proof",
      suggested_duration_seconds: 6,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-7",
          path: "Ask_AI.jpg",
          sha256: "2710913dfe96e989a5e07519494a6b0cd48da9f3f6af99db3daaa25aed60bb9a",
          relation_type: "explicit_match"
        }
      ],
      related_features: [
        {
          candidate_feature_id: "cf-1",
          title: "added ASK AI, Monthly report and yearly report, shared spaces.",
          commit_shas: ["49092f92ed69e8edbf970a57d87a37626251711c"],
          capability: "Ask AI Financial Insights"
        }
      ],
      claims: [
        {
          claim_id: "claim-3",
          text: "Conversational query interface for spending patterns and category trends",
          source_type: "release_commit",
          source_ref: "49092f92ed69e8edbf970a57d87a37626251711c",
          is_grounded: true
        },
        {
          claim_id: "claim-4",
          text: "Structured financial insight cards for top expenses and spending summaries",
          source_type: "release_commit",
          source_ref: "4907c87375d35caefc269b9835e0908f2038596d",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Ask AI Anything",
        on_screen_text: [
          "Ask AI Anything",
          "Top Categories • Executive Summary"
        ],
        voiceover_suggestion: "Ask AI anything about your money. Get instant category breakdowns and executive summaries.",
        visual_treatment: "9:16 mobile device frame showing Ask_AI.jpg thread with dynamic vertical scroll and AI insight card glow",
        motion_style: "Smooth vertical scroll tracking insight response cards with accent halo"
      },
      presentation: {
        layout_template: "mobile_portrait",
        badge_text: "AI INTELLIGENCE",
        motion: {
          type: "scroll",
          direction: "vertical",
          start_offset_px: 0,
          end_offset_px: -560,
          duration_seconds: 6
        },
        masks: [
          {
            id: "mask-top-bar",
            label: "Top Bar Privacy Claim Mask",
            coordinate_space: "container_pixels",
            x: 140,
            y: 131,
            width: 390,
            height: 35,
            color: "#121212",
            border_radius: 0,
            track_with_motion: true
          },
          {
            id: "mask-card-1",
            label: "Card 1 Privacy Claim Mask",
            coordinate_space: "container_pixels",
            x: 52,
            y: 763,
            width: 235,
            height: 42,
            color: "#1E1E1E",
            border_radius: 6,
            track_with_motion: true
          },
          {
            id: "mask-card-2",
            label: "Card 2 Privacy Claim Mask",
            coordinate_space: "container_pixels",
            x: 52,
            y: 1498,
            width: 235,
            height: 44,
            color: "#1E1E1E",
            border_radius: 6,
            track_with_motion: true
          },
          {
            id: "mask-card-3",
            label: "Card 3 Privacy Claim Mask",
            coordinate_space: "container_pixels",
            x: 52,
            y: 2154,
            width: 235,
            height: 44,
            color: "#1E1E1E",
            border_radius: 6,
            track_with_motion: true
          }
        ],
        highlights: [
          {
            id: "ai-insight-glow",
            type: "glow",
            coordinate_space: "container_pixels",
            x: 18,
            y: 610,
            width: 744,
            height: 310,
            color: "#3B82F6",
            border_radius: 20,
            start_time_ratio: 0.55,
            track_with_motion: false
          }
        ],
        headline_override: "Ask AI Anything",
        subtext_override: "Top Categories • Executive Summary"
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    {
      id: "scene-4",
      purpose: "feature_proof",
      suggested_duration_seconds: 7,
      visual_source: "genuine_evidence",
      evidence_refs: [
        {
          evidence_id: "ev-17",
          path: "Monthly_report.jpg",
          sha256: "7021d7b470533a991e5bb78499a620f0eadc3d0390e9cfabcb55f1a8df244808",
          relation_type: "explicit_match"
        },
        {
          evidence_id: "ev-27",
          path: "Yearly_report.jpg",
          sha256: "c41686d3f0f0d6c96b8cac5034ca0bb1d609abfc3689a7a3af4f6ecda4102e5a",
          relation_type: "explicit_match"
        },
        {
          evidence_id: "ev-16",
          path: "Generate_Report_Screen.jpg",
          sha256: "84611f528da9d898d52bc50d96992b64ec551e454fb75f49b0f7633e13374993",
          relation_type: "explicit_match"
        }
      ],
      related_features: [
        {
          candidate_feature_id: "cf-1",
          title: "added ASK AI, Monthly report and yearly report, shared spaces.",
          commit_shas: ["49092f92ed69e8edbf970a57d87a37626251711c"],
          capability: "Financial Reviews & Statement Generation"
        }
      ],
      claims: [
        {
          claim_id: "claim-5",
          text: "Monthly and annual financial analytics dashboard with category breakdowns",
          source_type: "release_commit",
          source_ref: "49092f92ed69e8edbf970a57d87a37626251711c",
          is_grounded: true
        },
        {
          claim_id: "claim-6",
          text: "12-month trajectory and cash flow volatility tracking",
          source_type: "release_commit",
          source_ref: "81e37ce3f10e7b8ec21dd59fbb68e22f7125dea6",
          is_grounded: true
        },
        {
          claim_id: "claim-7",
          text: "Generate financial statements and reports in PDF and CSV formats",
          source_type: "release_commit",
          source_ref: "49092f92ed69e8edbf970a57d87a37626251711c",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Reviews & Statement Exports",
        on_screen_text: [
          "Monthly & Annual Reviews",
          "12-Month Volatility Trajectory • PDF & CSV Export"
        ],
        voiceover_suggestion: "Review monthly velocity, track twelve-month trajectory, and export PDF statements.",
        visual_treatment: "Seamless horizontal swipe between Monthly Review and 12-Month Trajectory dashboards with cyan trajectory focus glow",
        motion_style: "Dynamic swipe transition with glowing analytical focus highlight"
      },
      presentation: {
        layout_template: "mobile_portrait",
        badge_text: "ANALYTICS & EXPORTS",
        subtext_override: "Monthly Review • 12-Month Volatility • PDF & CSV Export",
        motion: {
          type: "swipe",
          direction: "horizontal",
          duration_seconds: 7,
          swipe_secondary_evidence_id: "ev-27"
        },
        masks: [],
        highlights: [
          {
            id: "trajectory-glow",
            type: "glow",
            coordinate_space: "container_pixels",
            x: 18,
            y: 640,
            width: 744,
            height: 440,
            color: "#06B6D4",
            border_radius: 20,
            start_time_ratio: 0.5,
            track_with_motion: false
          }
        ],
        headline_override: "Monthly & Annual Reviews"
      },
      evidence_sufficiency: "sufficient",
      scene_review_status: "approved"
    },
    {
      id: "scene-5",
      purpose: "summary_outro",
      suggested_duration_seconds: 8,
      visual_source: "animated_diagram",
      evidence_refs: [],
      related_features: [],
      claims: [
        {
          claim_id: "claim-8",
          text: "FIN OS Pro availability on iOS and Android with comprehensive intelligence suite",
          source_type: "creative_copy",
          source_ref: "brief.cta",
          is_grounded: true
        }
      ],
      creative_proposal: {
        headline: "Your Money Deserves an OS",
        on_screen_text: [
          "Your Money Deserves an OS",
          "Download FIN OS Pro Today • iOS & Android"
        ],
        voiceover_suggestion: "Stop tracking in the dark. Give your money an operating system. Download FIN OS Pro today.",
        visual_treatment: "Grand closing hero lockup with illuminated feature pillars, pulsating download badge, and official destination link",
        motion_style: "Converging multi-stream flow into central FIN OS hero badge and glowing CTA button"
      },
      motion_scene: {
        schema_version: "1.0.0",
        duration: 8,
        canvas: {
          width: 1080,
          height: 1920,
          background: "#080D1A"
        },
        theme: {
          background: "#080D1A",
          surface: "#0F1A30",
          surface2: "#1E293B",
          border: "rgba(59, 130, 246, 0.4)",
          text_primary: "#FFFFFF",
          text_secondary: "#94A3B8",
          accent: "#3B82F6",
          accent2: "#10B981",
          accent3: "#06B6D4",
          node_fill: "#102040",
          node_stroke: "rgba(59, 130, 246, 0.7)",
          edge_stroke: "rgba(59, 130, 246, 0.5)",
          flow_fill: "#10B981",
          font_family: "Outfit, Inter, system-ui, sans-serif",
          font_size_title: 62,
          font_size_subtitle: 28,
          font_size_node_label: 24,
          font_size_callout: 26
        },
        title_y: 220,
        title_color: "#FFFFFF",
        nodes: [
          { id: "hero-badge", label: "FIN OS PRO", shape: "rounded", x: 260, y: 680, width: 560, height: 160 },
          { id: "feat-ai", label: "Conversational AI Insights", shape: "pill", x: 100, y: 440, width: 400, height: 85 },
          { id: "feat-reviews", label: "12-Month Volatility Analytics", shape: "pill", x: 580, y: 440, width: 400, height: 85 },
          { id: "feat-export", label: "PDF & CSV Statements", shape: "pill", x: 100, y: 940, width: 400, height: 85 },
          { id: "feat-privacy", label: "Local Privacy Guard", shape: "pill", x: 580, y: 940, width: 400, height: 85 },
          { id: "btn-download", label: "Download on iOS & Android", shape: "rounded", x: 200, y: 1180, width: 680, height: 120 },
          { id: "pill-url", label: "finos.app/download", shape: "pill", x: 340, y: 1380, width: 400, height: 80 }
        ],
        edges: [
          { id: "e-ai-hero", source: "feat-ai", target: "hero-badge", curved: true, arrow: true },
          { id: "e-rev-hero", source: "feat-reviews", target: "hero-badge", curved: true, arrow: true },
          { id: "e-hero-exp", source: "hero-badge", target: "feat-export", curved: true, arrow: true },
          { id: "e-hero-priv", source: "hero-badge", target: "feat-privacy", curved: true, arrow: true },
          { id: "e-hero-btn", source: "hero-badge", target: "btn-download", curved: false, arrow: true },
          { id: "e-btn-url", source: "btn-download", target: "pill-url", curved: false, arrow: false }
        ],
        animation_sequence: [
          { type: "title_reveal", start_time: 0.1, duration: 0.8, easing: "spring" },
          { type: "scale_in", node_id: "hero-badge", start_time: 0.3, duration: 0.8, easing: "spring" },
          { type: "fade_in", node_id: "feat-ai", start_time: 0.8, duration: 0.4, easing: "ease-out" },
          { type: "fade_in", node_id: "feat-reviews", start_time: 1.0, duration: 0.4, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-ai-hero", start_time: 1.2, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-rev-hero", start_time: 1.3, duration: 0.5, easing: "ease-out" },
          { type: "fade_in", node_id: "feat-export", start_time: 1.6, duration: 0.4, easing: "ease-out" },
          { type: "fade_in", node_id: "feat-privacy", start_time: 1.8, duration: 0.4, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-hero-exp", start_time: 2.0, duration: 0.5, easing: "ease-out" },
          { type: "draw_edge", edge_id: "e-hero-priv", start_time: 2.1, duration: 0.5, easing: "ease-out" },
          { type: "scale_in", node_id: "btn-download", start_time: 2.5, duration: 0.7, easing: "spring" },
          { type: "draw_edge", edge_id: "e-hero-btn", start_time: 2.8, duration: 0.5, easing: "ease-out" },
          { type: "flow_indicator", edge_id: "e-hero-btn", start_time: 3.1, duration: 1.2, color: "#10B981", count: 2 },
          { type: "scale_in", node_id: "pill-url", start_time: 3.4, duration: 0.5, easing: "spring" },
          { type: "node_highlight", node_id: "btn-download", start_time: 3.8, duration: 3.2, color: "#10B981" },
          {
            type: "callout_appear",
            target_id: "callout-cta",
            text: "Take control of your money today.",
            start_time: 4.2,
            duration: 2.8,
            x: 540,
            y: 1640,
            width: 780,
            box_height: 90
          }
        ]
      },
      evidence_sufficiency: "not_required",
      scene_review_status: "approved"
    }
  ],
  unresolved_items: [],
  warnings: [],
  exclusions: []
};

// Validate individual components
for (const scene of storyboard.scenes) {
  if (scene.visual_source === "animated_diagram") {
    validateMotionScene(scene.motion_scene, {
      sceneId: scene.id,
      sceneDuration: scene.suggested_duration_seconds
    });
  }
  if (scene.presentation) {
    validateScenePresentation(scene.presentation, {
      sceneId: scene.id,
      layoutTemplate: storyboard.metadata.layout_template
    });
  }
}

const outDir = path.resolve("validation_run/fin-os-pro-ad-v6");
const outFile = path.join(outDir, "storyboard-v6.json");
writeFileSync(outFile, JSON.stringify(storyboard, null, 2) + "\n", "utf8");
console.log("Successfully wrote storyboard-v6.json to", outFile);

const blockers = deriveApprovalBlockers(storyboard, { baseDir: outDir });
if (blockers.length > 0) {
  console.error("BLOCKERS FOUND:", blockers);
  process.exit(1);
} else {
  console.log("DeriveApprovalBlockers passed with 0 blockers!");
}
