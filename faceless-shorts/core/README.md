# Faceless Shorts Core Engine

This directory provides the canonical reference runtime and math primitives for the faceless-shorts styles:

- `lib.js`: Canvas context management, color palette tokens, math helpers (`clamp`, `lerp`, `seg`, easing curves), and 2D drawing primitives.
- `timing.js`: Narration clock, script lines/words synchronizer, and word timestamp lookups (`Wd`, `L`, `Le`).
- `board.js`: Style-sheet generator board (1920x1080) used for rendering style guideline posters and component previews.

## Design Note: Self-Contained Style Example Bundles
In `faceless-shorts`, each style in `styles/<style>/example/` is intentionally structured as a fully self-contained, zero-dependency standalone project. When a user runs `new_video.sh <style> <short-name>`, the script clones `styles/<style>/example` directly to `~/faceless-shorts/<short-name>/` so it can run and render completely offline without relative symlinks, path resolution issues across directories, or monorepo coupling.

As such:
1. `faceless-shorts/core/` serves as the authoritative, unified upstream implementation of shared runtime logic.
2. The local `lib.js`, `timing.js`, and `board.js` in each style directory are vendored local mirrors to maintain standalone copyability.
3. Divergent style modules (`captions.js`, `kit.js`, `props.js`, `toon.js`) are style-specific artistic implementations (e.g. 2D flat paper vs 3D Three.js cartoon characters) and are maintained within their respective style packages.
