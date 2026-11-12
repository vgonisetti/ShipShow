import {
  copyFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { gateError } from "./gate.mjs";
import { measureAudioDuration } from "./narration.mjs";
import { estimateSpeechDuration } from "../common/timing.mjs";
import { generateHyperframesIndexHtml } from "./templates/index.mjs";

/**
 * Gate B: Composition Staging
 */
export function stageComposition({ storyboard, verifiedEvidenceMap, outputDir, narrationDir = null, timingPolicy = "warn" }) {
  const compDir = path.join(outputDir, "composition");
  const assetsDir = path.join(compDir, "assets");
  const evidenceStageDir = path.join(assetsDir, "evidence");
  const audioStageDir = path.join(assetsDir, "audio");

  mkdirSync(evidenceStageDir, { recursive: true });

  // Copy verified evidence files deterministically
  const stagedAssetMap = new Map(); // evidence_id -> stagedRelativePath (e.g. assets/evidence/ev-1.png)

  for (const [evId, info] of verifiedEvidenceMap.entries()) {
    const ext = path.extname(info.physicalPath) || `.${info.format}`;
    const safeBaseName = `${evId}${ext}`;
    const targetPath = path.join(evidenceStageDir, safeBaseName);

    copyFileSync(info.physicalPath, targetPath);

    // Staged path relative to composition/
    stagedAssetMap.set(evId, `assets/evidence/${safeBaseName}`);
  }

  // Copy optional narration audio
  const stagedAudioMap = new Map();
  if (narrationDir && existsSync(narrationDir)) {
    mkdirSync(audioStageDir, { recursive: true });
    for (const scene of storyboard.scenes) {
      const candidates = [`${scene.id}.wav`, `${scene.id}.mp3`, `${scene.id}.m4a`];
      for (const cand of candidates) {
        const audioSrc = path.join(narrationDir, cand);
        if (existsSync(audioSrc)) {
          const targetPath = path.join(audioStageDir, cand);
          copyFileSync(audioSrc, targetPath);
          const cueDuration = measureAudioDuration(targetPath);
          const maxWindow = Math.max(0.5, scene.suggested_duration_seconds - 0.2);
          if (timingPolicy === "strict" && cueDuration > maxWindow) {
            throw gateError(
              "TIMING_CONFLICT",
              `Scene "${scene.id}" narration audio duration (${cueDuration.toFixed(2)}s) exceeds scene duration window (${maxWindow.toFixed(2)}s) under strict timing policy. Re-plan storyboard with --timing-policy expand or lengthen scene.`
            );
          }
          stagedAudioMap.set(scene.id, {
            path: `assets/audio/${cand}`,
            duration: cueDuration,
          });
          break;
        }
      }
    }
  }

  if (timingPolicy === "strict" && (!narrationDir || !existsSync(narrationDir))) {
    for (const scene of storyboard.scenes) {
      const text = scene.creative_proposal?.voiceover_suggestion;
      if (text) {
        const est = estimateSpeechDuration(text);
        const maxWindow = Math.max(0.5, scene.suggested_duration_seconds - 0.2);
        if (est > maxWindow) {
          throw gateError(
            "TIMING_CONFLICT",
            `Scene "${scene.id}" estimated voiceover duration (${est.toFixed(2)}s) exceeds scene duration window (${maxWindow.toFixed(2)}s) under strict timing policy. Re-plan storyboard with --timing-policy expand or lengthen scene.`
          );
        }
      }
    }
  }

  // Stage optional BGM audio track (Phase 13.5)
  const bgmConfig = storyboard?.metadata?.shorts_config?.bgm;
  if (bgmConfig && bgmConfig.track) {
    let resolvedBgm = null;
    if (path.isAbsolute(bgmConfig.track) && existsSync(bgmConfig.track)) {
      resolvedBgm = bgmConfig.track;
    } else {
      const cand1 = path.resolve(bgmConfig.track);
      if (existsSync(cand1)) {
        resolvedBgm = cand1;
      }
    }
    if (resolvedBgm) {
      mkdirSync(audioStageDir, { recursive: true });
      const targetBgm = path.join(audioStageDir, path.basename(resolvedBgm));
      copyFileSync(resolvedBgm, targetBgm);
    }
  }

  // Generate shipshow-plan.md (and brag-plan.md for backward compatibility)
  const planMd = generateShipShowPlanMarkdown(storyboard);
  writeFileSync(path.join(outputDir, "shipshow-plan.md"), planMd, "utf8");
  writeFileSync(path.join(outputDir, "brag-plan.md"), planMd, "utf8");
  process.stderr.write("Warning (DEPRECATED): Writing legacy alias 'brag-plan.md'. This alias is deprecated and will be removed in ShipShow v0.2.0. Please update scripts to consume 'shipshow-plan.md'.\n");

  // Generate composition-brief.md with Additive Evidence Section
  const briefMd = generateCompositionBriefMarkdown(storyboard, stagedAssetMap, verifiedEvidenceMap);
  writeFileSync(path.join(outputDir, "composition-brief.md"), briefMd, "utf8");

  // Generate composition/index.html (Minimal, validated Hyperframes composition)
  const indexHtml = generateHyperframesIndexHtml(storyboard, stagedAssetMap, stagedAudioMap);
  writeFileSync(path.join(compDir, "index.html"), indexHtml, "utf8");

  return {
    outputDir,
    compDir,
    stagedAssetMap,
    stagedAudioMap,
  };
}

export function generateShipShowPlanMarkdown(storyboard) {
  const m = storyboard.metadata;
  let lines = [
    `# Launch Plan: ${m.title}`,
    ``,
    `* **Target Duration:** ${m.target_duration_seconds}s (Estimated: ${m.estimated_duration_seconds}s)`,
    `* **Format:** ${m.format}`,
    `* **Tone:** ${m.tone}`,
    `* **Brand:** ${m.brand.name} (Primary: ${m.brand.primary_color}, Accent: ${m.brand.accent_color})`,
    ``,
    `## Storyboard Scenes`,
    ``,
  ];

  for (const s of storyboard.scenes) {
    lines.push(`### ${s.id} — ${s.purpose} (${s.suggested_duration_seconds}s)`);
    lines.push(`* **Visual Source:** ${s.visual_source}`);
    lines.push(`* **Headline:** ${s.creative_proposal.headline}`);
    if (s.creative_proposal.on_screen_text?.length > 0) {
      lines.push(`* **On-screen Copy:** ${s.creative_proposal.on_screen_text.join(" | ")}`);
    }
    if (s.creative_proposal.voiceover_suggestion) {
      lines.push(`* **Voiceover:** "${s.creative_proposal.voiceover_suggestion}"`);
    }
    if (s.claims?.length > 0) {
      lines.push(`* **Grounded Claims:**`);
      for (const c of s.claims) {
        lines.push(`  - [${c.claim_id}] ${c.text} (Source: ${c.source_type} / ${c.source_ref})`);
      }
    }
    lines.push(``);
  }

  return lines.join("\n");
}

export const generateBragPlanMarkdown = generateShipShowPlanMarkdown;

export function generateCompositionBriefMarkdown(storyboard, stagedAssetMap, verifiedEvidenceMap) {
  const m = storyboard.metadata;
  let lines = [
    `# Composition Brief: ${m.title}`,
    ``,
    `## 1. Visual Identity`,
    `- Brand: ${m.brand.name}`,
    `- Primary Color: ${m.brand.primary_color}`,
    `- Accent Color: ${m.brand.accent_color}`,
    `- Font: ${m.brand.font}`,
    `- Format: ${m.format}`,
    ``,
    `## 2. Timeline & Scene Breakdown`,
    ``,
  ];

  for (const s of storyboard.scenes) {
    lines.push(`### ${s.id}`);
    lines.push(`- Purpose: ${s.purpose}`);
    lines.push(`- Duration: ${s.suggested_duration_seconds}s`);
    lines.push(`- Visual: ${s.creative_proposal.visual_treatment}`);
    lines.push(`- Motion: ${s.creative_proposal.motion_style}`);
    lines.push(``);
  }

  lines.push(`## 3. Evidence by Scene (Additive Extension)`);
  lines.push(``);

  for (const s of storyboard.scenes) {
    lines.push(`### Evidence for ${s.id}`);
    if (!s.evidence_refs || s.evidence_refs.length === 0) {
      lines.push(`- None required / motion graphic.`);
    } else {
      for (const ref of s.evidence_refs) {
        const staged = stagedAssetMap.get(ref.evidence_id);
        const ev = verifiedEvidenceMap.get(ref.evidence_id);
        lines.push(`- Evidence ID: ${ref.evidence_id}`);
        lines.push(`  - Staged Asset: ${staged}`);
        lines.push(`  - Relation: ${ref.relation_type}`);
        lines.push(`  - SHA-256: ${ref.sha256}`);
        lines.push(`  - Media Type: ${ev?.mediaType || "image"}`);
      }
    }
    lines.push(``);
  }

  return lines.join("\n");
}
