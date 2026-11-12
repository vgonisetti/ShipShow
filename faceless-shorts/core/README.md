# Faceless Shorts Core Engine

This directory provides the canonical shared runtime and math primitives for the faceless-shorts styles:

- `lib.js`: Canvas context management, color palette tokens, math helpers (`clamp`, `lerp`, `seg`, easing curves), and 2D drawing primitives.
- `timing.js`: Narration clock, script lines/words synchronizer, and word timestamp lookups (`Wd`, `L`, `Le`).
- `board.js`: Style-sheet generator board (1920x1080) used for rendering style guideline posters and component previews.

Styles can re-export or reference these modules directly from `faceless-shorts/core/`.
