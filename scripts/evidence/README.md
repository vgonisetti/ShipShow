# Evidence Ingestion

The evidence ingester scans genuine product media assets (screenshots, screen recordings) and builds a versioned, reproducible `evidence-manifest.json` conforming to [`schemas/evidence-manifest.schema.json`](../../schemas/evidence-manifest.schema.json).

```bash
node scripts/evidence/ingest.mjs --dir path/to/evidence [--out evidence-manifest.json]
```

## Features & Guarantees

- **No Remote Calls:** Runs entirely locally; no network activity and no external AI services.
- **Strictly Non-Destructive:** Opens assets in read-only mode (`r`). Source assets are never modified, moved, or deleted.
- **Validated Signatures:** Rejects files whose binary header signatures (magic bytes) mismatch their file extension or contain unsupported media types.
- **Supported Formats:**
  - **Images:** PNG (`.png`), JPEG (`.jpg`, `.jpeg`), WebP (`.webp`)
  - **Videos:** MP4 (`.mp4`), WebM (`.webm`)
- **Deduplication:** Computes SHA-256 for all items; identical items are cataloged with `is_duplicate: true` and `duplicate_of: <original_id>`.
- **Dimensions & Durations:** Parses width/height natively for PNG, JPEG, and WebP. Queries `ffprobe` locally when available for video width, height, and duration.
- **Relative Path Hygiene:** Only outputs relative posix-style paths within the evidence root.

## CLI Usage

| Option | Meaning |
|---|---|
| `--dir <dir>` | Path to the directory containing evidence files. |
| `--recursive` | Recursively scan subfolders inside `--dir`. |
| `--files <f1,f2>` | Explicit comma-separated list of relative files to ingest. |
| `--meta <file>` | Optional JSON file supplying descriptions or links to release items. |
| `--out <file>` | Output file path (defaults to standard output). |
| `--skip-ffprobe` | Skip invoking `ffprobe` for video files. |
| `--help` | Show command usage. |

## Companion Metadata (`--meta`)

You can provide human notes or link evidence to candidate features from `release-analysis.json`:

```json
{
  "screenshots/export-modal.png": {
    "description": "Export CSV button state after release",
    "related_release": {
      "candidate_feature_id": "cf-1",
      "commit_shas": ["9461db1d726615bcfab5bba3f00ce5545ee2b9e6"]
    }
  }
}
```

All descriptions are sanitized (control and bidi override characters removed). All items begin with `review_status: "unreviewed"`.
