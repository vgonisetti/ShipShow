// scripts/review/ui.mjs
// Offline, zero-dependency visual review dashboard for ShipShow storyboards.

export function renderReviewHtml({ storyboard, csrfToken, reviewerInfo = {}, blockers = [] }) {
  const initialData = JSON.stringify({ storyboard, csrfToken, reviewerInfo, blockers });
  // Escape closing script tags to prevent injection
  const safeData = initialData.replace(/<\/script>/gi, "<\\/script>");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ShipShow Visual Review — ${escapeHtml(storyboard.metadata?.title || "Storyboard Review")}</title>
  <style>
    :root {
      --bg: #0d1117;
      --card-bg: #161b22;
      --card-border: #30363d;
      --text: #c9d1d9;
      --text-bright: #f0f6fc;
      --text-muted: #8b949e;
      --accent: #58a6ff;
      --success: #238636;
      --success-bright: #2ea043;
      --warning: #d29922;
      --danger: #f85149;
      --tag-bg: #21262d;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 0;
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }

    header {
      background: #010409;
      border-bottom: 1px solid var(--card-border);
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-shrink: 0;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .logo {
      font-size: 1.2rem;
      font-weight: 700;
      color: var(--text-bright);
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .logo span { color: var(--accent); }

    .status-badge {
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      padding: 3px 8px;
      border-radius: 12px;
      letter-spacing: 0.5px;
    }

    .status-pending { background: rgba(210, 153, 34, 0.2); color: var(--warning); border: 1px solid var(--warning); }
    .status-approved { background: rgba(46, 160, 67, 0.2); color: var(--success-bright); border: 1px solid var(--success-bright); }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 16px;
    }

    .reviewer-meta {
      font-size: 0.85rem;
      color: var(--text-muted);
      text-align: right;
    }

    .reviewer-meta strong {
      color: var(--text-bright);
    }

    .btn {
      cursor: pointer;
      font-weight: 600;
      font-size: 0.85rem;
      padding: 8px 16px;
      border-radius: 6px;
      border: 1px solid transparent;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.15s ease;
    }

    .btn-primary {
      background: var(--success);
      color: #fff;
      border-color: rgba(240, 246, 252, 0.1);
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--success-bright);
    }

    .btn-primary:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .btn-secondary {
      background: var(--tag-bg);
      color: var(--text);
      border-color: var(--card-border);
    }

    .btn-secondary:hover {
      background: #30363d;
    }

    main {
      flex: 1;
      display: flex;
      overflow: hidden;
    }

    .scene-sidebar {
      width: 320px;
      background: #010409;
      border-right: 1px solid var(--card-border);
      overflow-y: auto;
      flex-shrink: 0;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .scene-item {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 6px;
      padding: 12px;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .scene-item:hover {
      border-color: var(--accent);
      background: #1c2128;
    }

    .scene-item.active {
      border-color: var(--accent);
      background: rgba(56, 139, 253, 0.1);
    }

    .scene-item-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 6px;
    }

    .scene-id {
      font-weight: 700;
      font-size: 0.8rem;
      color: var(--accent);
    }

    .scene-duration {
      font-size: 0.75rem;
      color: var(--text-muted);
    }

    .scene-item-title {
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--text-bright);
      margin-bottom: 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .scene-item-copy {
      font-size: 0.75rem;
      color: var(--text-muted);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .scene-view {
      flex: 1;
      overflow-y: auto;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .metadata-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 16px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 16px;
    }

    .meta-field-label {
      font-size: 0.75rem;
      color: var(--text-muted);
      text-transform: uppercase;
      font-weight: 600;
      margin-bottom: 2px;
    }

    .meta-field-value {
      font-size: 0.95rem;
      font-weight: 600;
      color: var(--text-bright);
    }

    .preview-container {
      background: #000;
      border: 1px solid var(--card-border);
      border-radius: 8px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 380px;
      position: relative;
    }

    .preview-media {
      max-width: 100%;
      max-height: 480px;
      object-fit: contain;
    }

    .preview-placeholder {
      color: var(--text-muted);
      font-size: 0.9rem;
      text-align: center;
      padding: 40px;
    }

    .claims-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 18px;
    }

    .card-title {
      font-size: 0.95rem;
      font-weight: 700;
      color: var(--text-bright);
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .claims-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .claim-item {
      background: #0d1117;
      border: 1px solid var(--card-border);
      border-radius: 6px;
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .claim-text {
      font-size: 0.85rem;
      color: var(--text-bright);
      font-weight: 500;
    }

    .claim-source {
      font-size: 0.75rem;
      color: var(--accent);
      font-family: monospace;
    }

    .blocker-alert {
      background: rgba(248, 81, 73, 0.1);
      border: 1px solid var(--danger);
      border-radius: 6px;
      padding: 12px 16px;
      color: #ff7b72;
      font-size: 0.85rem;
      margin-bottom: 16px;
    }

    .blocker-alert ul {
      margin-left: 20px;
      margin-top: 6px;
    }

    .banner {
      background: rgba(46, 160, 67, 0.15);
      border: 1px solid var(--success);
      color: var(--text-bright);
      padding: 12px 16px;
      border-radius: 6px;
      font-size: 0.85rem;
      margin-bottom: 16px;
      display: none;
    }

    .banner.active { display: block; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="logo">Ship<span>Show</span> Review</div>
      <div id="statusBadge" class="status-badge ${storyboard.review_summary?.status === 'approved' ? 'status-approved' : 'status-pending'}">
        ${storyboard.review_summary?.status || 'pending_review'}
      </div>
    </div>
    <div class="header-actions">
      <div class="reviewer-meta">
        <div>Reviewer: <strong id="reviewerLabel">${escapeHtml(reviewerInfo.reviewer || "Local Reviewer")}</strong></div>
        <div style="font-family: monospace; font-size: 0.7rem;">Fingerprint: ${reviewerInfo.fingerprint ? reviewerInfo.fingerprint.slice(0, 16) + '...' : 'pending'}</div>
      </div>
      <button id="btnApprove" class="btn btn-primary" ${storyboard.review_summary?.status === 'approved' || (blockers && blockers.length > 0) ? 'disabled' : ''}>
        ✔ Approve & Cryptographically Seal
      </button>
      <button id="btnExit" class="btn btn-secondary">Exit</button>
    </div>
  </header>

  <main>
    <div class="scene-sidebar" id="scenesList">
      <!-- Scene items injected here -->
    </div>

    <div class="scene-view">
      <div id="approvalBanner" class="banner">
        ✔ <strong>Storyboard successfully approved & sealed with Ed25519.</strong> Ready for video rendering.
      </div>

      <div id="blockerContainer"></div>

      <div class="metadata-card">
        <div>
          <div class="meta-field-label">Target Duration</div>
          <div class="meta-field-value">${storyboard.metadata?.target_duration_seconds || 20}s</div>
        </div>
        <div>
          <div class="meta-field-label">Format / Canvas</div>
          <div class="meta-field-value">${storyboard.metadata?.format || "16:9"}</div>
        </div>
        <div>
          <div class="meta-field-label">Total Scenes</div>
          <div class="meta-field-value">${storyboard.scenes?.length || 0}</div>
        </div>
        <div>
          <div class="meta-field-label">Cryptographic Seal</div>
          <div class="meta-field-value" id="sealVersion">${storyboard.review_summary?.seal_version || (storyboard.review_summary?.approval_signature ? 'v1-hmac' : 'None')}</div>
        </div>
      </div>

      <div class="preview-container" id="mediaPreview">
        <div class="preview-placeholder">Select a scene to preview evidence and motion</div>
      </div>

      <div class="claims-card">
        <div class="card-title">
          <span>Voiceover & Creative Copy</span>
        </div>
        <div id="voiceoverText" style="font-size: 0.95rem; color: var(--text-bright); line-height: 1.6; margin-bottom: 16px;">
          <!-- Voiceover copy -->
        </div>

        <div class="card-title">
          <span>Grounded Factual Claims</span>
        </div>
        <div class="claims-list" id="claimsList">
          <!-- Claims injected here -->
        </div>
      </div>
    </div>
  </main>

  <script id="initial-data" type="application/json">
    ${safeData}
  </script>

  <script>
    (function() {
      const data = JSON.parse(document.getElementById('initial-data').textContent);
      const sb = data.storyboard;
      let activeIndex = 0;

      const scenesList = document.getElementById('scenesList');
      const mediaPreview = document.getElementById('mediaPreview');
      const voiceoverText = document.getElementById('voiceoverText');
      const claimsList = document.getElementById('claimsList');
      const btnApprove = document.getElementById('btnApprove');
      const btnExit = document.getElementById('btnExit');
      const statusBadge = document.getElementById('statusBadge');
      const blockerContainer = document.getElementById('blockerContainer');
      const approvalBanner = document.getElementById('approvalBanner');
      const sealVersion = document.getElementById('sealVersion');

      if (data.blockers && data.blockers.length > 0) {
        blockerContainer.innerHTML = \`
          <div class="blocker-alert">
            <strong>Approval Blocked:</strong> Unresolved blockers exist:
            <ul>\${data.blockers.map(b => \`<li>\${escapeHtml(b.message || b)}</li>\`).join('')}</ul>
          </div>
        \`;
      }

      function escapeHtml(str) {
        if (!str) return '';
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function renderSidebar() {
        scenesList.innerHTML = '';
        (sb.scenes || []).forEach((sc, i) => {
          const item = document.createElement('div');
          item.className = 'scene-item' + (i === activeIndex ? ' active' : '');
          item.innerHTML = \`
            <div class="scene-item-header">
              <span class="scene-id">#\${i + 1} \${escapeHtml(sc.id)}</span>
              <span class="scene-duration">\${sc.suggested_duration_seconds || 4}s</span>
            </div>
            <div class="scene-item-title">\${escapeHtml(sc.title || sc.creative_proposal?.headline || 'Scene')}</div>
            <div class="scene-item-copy">\${escapeHtml(sc.creative_proposal?.voiceover_suggestion || '')}</div>
          \`;
          item.addEventListener('click', () => {
            activeIndex = i;
            renderSidebar();
            renderActiveScene();
          });
          scenesList.appendChild(item);
        });
      }

      function renderActiveScene() {
        const sc = (sb.scenes || [])[activeIndex];
        if (!sc) return;

        voiceoverText.textContent = sc.creative_proposal?.voiceover_suggestion || 'No voiceover suggestion provided.';

        // Render Evidence Media
        mediaPreview.innerHTML = '';
        if (sc.evidence_id) {
          const mediaUrl = '/api/evidence/' + encodeURIComponent(sc.evidence_id);
          const ext = (sc.evidence_file || '').toLowerCase();
          if (ext.endsWith('.mp4') || ext.endsWith('.webm')) {
            const video = document.createElement('video');
            video.className = 'preview-media';
            video.controls = true;
            video.src = mediaUrl;
            mediaPreview.appendChild(video);
          } else {
            const img = document.createElement('img');
            img.className = 'preview-media';
            img.src = mediaUrl;
            img.alt = sc.title || 'Evidence preview';
            img.onerror = () => {
              mediaPreview.innerHTML = \`<div class="preview-placeholder">Evidence file (\${escapeHtml(sc.evidence_id)}) preview unavailable</div>\`;
            };
            mediaPreview.appendChild(img);
          }
        } else {
          mediaPreview.innerHTML = '<div class="preview-placeholder">No visual evidence linked for this scene.</div>';
        }

        // Render Claims
        claimsList.innerHTML = '';
        const claims = sc.grounded_claims || [];
        if (claims.length === 0) {
          claimsList.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem;">No explicit grounded claims declared.</div>';
        } else {
          claims.forEach(c => {
            const el = document.createElement('div');
            el.className = 'claim-item';
            el.innerHTML = \`
              <div class="claim-text">✔ \${escapeHtml(c.claim || c)}</div>
              <div class="claim-source">Source: \${escapeHtml(c.source_file || 'commit-history')}</div>
            \`;
            claimsList.appendChild(el);
          });
        }
      }

      btnApprove.addEventListener('click', async () => {
        btnApprove.disabled = true;
        btnApprove.textContent = 'Signing...';

        try {
          const resp = await fetch('/api/approve', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': data.csrfToken,
            },
          });
          const result = await resp.json();
          if (!resp.ok) {
            throw new Error(result.error || 'Approval failed');
          }

          statusBadge.textContent = 'APPROVED';
          statusBadge.className = 'status-badge status-approved';
          sealVersion.textContent = result.seal_version || 'v2-ed25519';
          approvalBanner.classList.add('active');
          btnApprove.textContent = '✔ Approved';
        } catch (err) {
          alert('Approval error: ' + err.message);
          btnApprove.disabled = false;
          btnApprove.textContent = '✔ Approve & Cryptographically Seal';
        }
      });

      btnExit.addEventListener('click', async () => {
        try {
          await fetch('/api/shutdown', {
            method: 'POST',
            headers: {
              'X-CSRF-Token': data.csrfToken,
            },
          });
        } catch {}
        window.close();
      });

      renderSidebar();
      renderActiveScene();
    })();
  </script>
</body>
</html>`;
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
