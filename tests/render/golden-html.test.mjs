// tests/render/golden-html.test.mjs
// Golden-file snapshot tests ensuring generateHyperframesIndexHtml remains 100% byte-identical across refactorings.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateHyperframesIndexHtml } from "../../scripts/render/adapter.mjs";

test("Golden Snapshot: Landscape (16:9) composition HTML matches golden fixture byte-for-byte", () => {
  const sbLandscape = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
  const assetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const audioMap = new Map([["scene-1", "assets/audio/scene-1.wav"]]);

  const actualHtml = generateHyperframesIndexHtml(sbLandscape, assetMap, audioMap);
  const expectedHtml = fs.readFileSync("tests/fixtures/golden/landscape-index.html", "utf8");

  assert.equal(actualHtml, expectedHtml, "Landscape HTML output must be byte-identical to golden fixture");
});

test("Golden Snapshot: Portrait (9:16) shorts composition HTML matches golden fixture byte-for-byte", () => {
  const sbPortrait = JSON.parse(fs.readFileSync("tests/fixtures/storyboard.json", "utf8"));
  sbPortrait.metadata.format = "9:16";
  sbPortrait.metadata.shorts_config = {
    platform: "tiktok",
    safe_zone: { top: 120, bottom: 280, left: 40, right: 120 },
    bgm: { track: "assets/audio/ambient_subtle.wav", volume: 0.2 },
  };
  const assetMap = new Map([["ev-1", "assets/evidence/ev-1.png"]]);
  const audioMap = new Map([["scene-1", "assets/audio/scene-1.wav"]]);

  const actualHtml = generateHyperframesIndexHtml(sbPortrait, assetMap, audioMap);
  const expectedHtml = fs.readFileSync("tests/fixtures/golden/portrait-index.html", "utf8");

  assert.equal(actualHtml, expectedHtml, "Portrait HTML output must be byte-identical to golden fixture");
});
