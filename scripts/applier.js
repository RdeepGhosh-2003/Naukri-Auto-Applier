/**
 * Naukri Automated Job Application - Core Crawl & Apply Engine
 * Scans Naukri job tuples, parses experience & salary, extracts recruiter contacts (Phone/Gmail),
 * auto-applies to Direct Apply postings, saves company site listings, handles pagination & multi-role queues.
 */

(function () {
  // CRITICAL GUARD: Only run in the top window
  if (window !== window.top) {
    console.log('[Naukri Auto-Applier] Child frame detected; skipping top-level crawler.');
    return;
  }

  let isRunning = false;
  let isHalted = false;
  let processedJobIds = new Set();
  let knownAppliedIds = new Set();
  let knownAppliedUrls = new Set();
  let knownSavedStaticIds = new Set();
  let knownSavedStaticUrls = new Set();

  function normUrlKey(u) {
    return String(u || '').split('#')[0].split('?')[0].trim().toLowerCase();
  }

  // Load and persist processed, applied, and non-retryable saved job IDs/URLs
  async function loadProcessedJobIds() {
    try {
      const data = await chrome.storage.local.get(['autoApplySession', 'appliedJobs', 'savedJobs']);
      const list = data?.autoApplySession?.processedJobIds || [];
      processedJobIds.clear();
      list.forEach(id => processedJobIds.add(String(id)));

      knownAppliedIds.clear();
      knownAppliedUrls.clear();
      for (const j of (data.appliedJobs || [])) {
        if (j?.id) knownAppliedIds.add(String(j.id));
        const u = normUrlKey(j?.url);
        if (u) knownAppliedUrls.add(u);
      }

      knownSavedStaticIds.clear();
      knownSavedStaticUrls.clear();
      for (const j of (data.savedJobs || [])) {
        const isRetryable = /incomplete|timeout|login|rejected|manual|failed|detail|apply\s*button|unconfirmed|error/i.test(String(j?.reason || ''));
        if (isRetryable) continue;
        if (j?.id) knownSavedStaticIds.add(String(j.id));
        const u = normUrlKey(j?.url);
        if (u) knownSavedStaticUrls.add(u);
      }
    } catch (_) {}
  }

  async function persistProcessedJobId(jobId) {
    if (!jobId) return;
    const cleanId = String(jobId);
    processedJobIds.add(cleanId);
    try {
      await sendRuntimeMessage({
        action: 'UPDATE_SESSION_FIELDS',
        addProcessedJobId: cleanId
      });
    } catch (_) {}
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function humanDelay(baseMs = 1200) {
    const jitter = Math.floor(Math.random() * 400) - 150;
    return sleep(Math.max(800, baseMs + jitter));
  }

  // Synthesize pleasant two-tone chime via Web Audio API (skip before user gesture to avoid Chromium autoplay errors)
  let sharedAudioCtx = null;
  function playAudioChime() {
    try {
      if (typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
      }
      const ctx = sharedAudioCtx;
      const startTone = () => {
        if (ctx.state !== 'running') return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15); // A5
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.4);
      };

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().then(startTone).catch(() => {});
      } else {
        startTone();
      }
    } catch (_) {}
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Unified left-docked vertical controller & live log panel (never overlaps right drawer or center job cards)
  let pillActivityLogs = [];
  let pillStats = { scanned: 0, applied: 0, saved: 0, skipped: 0 };
  let pillCollapsed = false;
  let pillActionHandler = null;
  let pillDoneTimer = null;
  let pillStorageSynced = false;

  function ensurePillStorageSync() {
    if (pillStorageSynced) return;
    pillStorageSynced = true;
    try {
      chrome.storage.local.get(['autoApplySession', 'sessionLogs'], (data) => {
        if (data?.autoApplySession?.stats) {
          pillStats = { ...pillStats, ...data.autoApplySession.stats };
        }
        if (Array.isArray(data?.sessionLogs) && data.sessionLogs.length > 0 && pillActivityLogs.length === 0) {
          pillActivityLogs = data.sessionLogs.slice(-80);
        }
        refreshPillMetricsAndLogs();
      });

      if (chrome.storage?.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          if (changes.autoApplySession?.newValue?.stats) {
            pillStats = { ...pillStats, ...changes.autoApplySession.newValue.stats };
          }
          if (Array.isArray(changes.sessionLogs?.newValue)) {
            pillActivityLogs = changes.sessionLogs.newValue.slice(-80);
          }
          refreshPillMetricsAndLogs();
        });
      }
    } catch (_) {}
  }

  let lastRenderedLogSig = '';

  function refreshPillMetricsAndLogs() {
    const pill = document.getElementById('naukri-auto-applier-pill');
    if (!pill) return;

    const sEl = pill.querySelector('#naukri-pill-stat-scanned');
    const aEl = pill.querySelector('#naukri-pill-stat-applied');
    const svEl = pill.querySelector('#naukri-pill-stat-saved');
    const skEl = pill.querySelector('#naukri-pill-stat-skipped');
    if (sEl) sEl.textContent = String(pillStats.scanned || 0);
    if (aEl) aEl.textContent = String(pillStats.applied || 0);
    if (svEl) svEl.textContent = String(pillStats.saved || 0);
    if (skEl) skEl.textContent = String(pillStats.skipped || 0);

    const logsEl = pill.querySelector('#naukri-pill-logs');
    if (logsEl) {
      const slice = pillActivityLogs.slice(-80);
      const last = slice[slice.length - 1];
      const sig = `${slice.length}|${last?.timestamp || ''}|${last?.message || ''}`;
      if (sig === lastRenderedLogSig && logsEl.childNodes.length > 0) return;
      lastRenderedLogSig = sig;

      const wasNearBottom = (logsEl.scrollHeight - logsEl.scrollTop - logsEl.clientHeight) < 36 || logsEl.scrollTop === 0;
      const prevScrollTop = logsEl.scrollTop;

      const logColors = {
        success: '#34d399',
        warning: '#fbbf24',
        error: '#f87171',
        info: '#cbd5e1'
      };
      if (slice.length === 0) {
        logsEl.innerHTML = '<div style="color:#64748b;font-size:11px;">Waiting for crawler activity...</div>';
      } else {
        logsEl.innerHTML = slice.map((entry) => {
          const color = logColors[entry.type] || '#cbd5e1';
          const ts = entry.timestamp ? `<span style="color:#64748b;margin-right:4px;">[${escapeHtml(entry.timestamp)}]</span>` : '';
          return `<div style="color:${color};font-size:11px;line-height:1.38;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.05);word-break:break-word;">${ts}${escapeHtml(entry.message || '')}</div>`;
        }).join('');
        logsEl.scrollTop = wasNearBottom ? logsEl.scrollHeight : prevScrollTop;
      }
    }
  }

  function applyPillPanelLayout(pill) {
    if (!pill) return;
    if (pillCollapsed) {
      pill.style.cssText = 'position: fixed; bottom: 16px; left: 12px; width: 252px; z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; pointer-events: auto;';
    } else {
      pill.style.cssText = 'position: fixed; top: 72px; bottom: 12px; left: 12px; width: 252px; max-height: calc(100vh - 84px); z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; pointer-events: auto; display: flex; flex-direction: column;';
    }
    const bodyEl = pill.querySelector('#naukri-pill-body');
    const toggleBtn = pill.querySelector('#naukri-pill-toggle-btn');
    if (bodyEl) bodyEl.style.display = pillCollapsed ? 'none' : 'flex';
    if (toggleBtn) toggleBtn.textContent = pillCollapsed ? '⬆ Expand' : '⬇';
  }

  function updateFloatingPill(text, options = {}) {
    const isDone = typeof options === 'boolean' ? options : Boolean(options.isDone);
    const status = options.status || (isDone ? 'success' : 'running');
    const actionButton = options.actionButton || null;
    const showStop = options.showStop !== false && !isDone;
    const showPause = options.showPause !== undefined
      ? Boolean(options.showPause)
      : (!isDone && showStop && !actionButton && status === 'running');

    if (pillDoneTimer) {
      clearTimeout(pillDoneTimer);
      pillDoneTimer = null;
    }

    ensurePillStorageSync();

    // Clean up any legacy or duplicate buttons
    const oldBtn = document.getElementById('naukri-standalone-auto-apply-btn');
    if (oldBtn) oldBtn.remove();

    const dotColors = {
      running: '#10b981',
      success: '#10b981',
      warning: '#f59e0b',
      mismatch: '#f59e0b',
      info: '#3b82f6'
    };
    const dotColor = dotColors[status] || '#10b981';

    let pill = document.getElementById('naukri-auto-applier-pill');
    if (!pill || !pill.dataset.initialized) {
      if (!pill) {
        pill = document.createElement('div');
        pill.id = 'naukri-auto-applier-pill';
        document.body.appendChild(pill);
      }
      pill.dataset.initialized = 'true';
      pill.innerHTML = `
        <div style="background: rgba(15, 23, 42, 0.96); color: #f8fafc; border: 1px solid rgba(148,163,184,0.22); box-shadow: 0 12px 32px rgba(0,0,0,0.48); border-radius: 14px; padding: 10px 11px; font-size: 12px; display: flex; flex-direction: column; gap: 8px; height: 100%; backdrop-filter: blur(10px); box-sizing: border-box;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-shrink: 0;">
            <div style="display: flex; align-items: center; gap: 7px; min-width: 0;">
              <span id="naukri-pill-dot" style="width: 9px; height: 9px; border-radius: 50%; background: ${dotColor}; box-shadow: 0 0 10px ${dotColor}; display: inline-block; flex-shrink: 0;"></span>
              <span style="font-weight: 700; font-size: 12px; color: #f8fafc; white-space: nowrap;">Naukri Auto</span>
            </div>
            <div style="display: flex; align-items: center; gap: 4px;">
              <button id="naukri-pill-toggle-btn" title="Collapse/Expand panel" style="background: #1e293b; color: #cbd5e1; border: 1px solid rgba(148,163,184,0.25); border-radius: 8px; padding: 3px 7px; font-size: 11px; font-weight: 700; cursor: pointer;">⬇</button>
              <button id="naukri-pill-close-btn" title="Dismiss" style="display: none; background: #334155; color: #e2e8f0; border: none; border-radius: 8px; padding: 3px 8px; font-size: 11px; font-weight: 700; cursor: pointer;">✕</button>
            </div>
          </div>

          <div id="naukri-pill-controls" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex-shrink: 0;">
            <button id="naukri-pill-action-btn" style="display: none; flex: 1; background: #10b981; color: white; border: none; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap;"></button>
            <button id="naukri-pill-pause-btn" style="display: none; flex: 1; background: #d97706; color: white; border: none; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap;">⏸ Pause</button>
            <button id="naukri-pill-stop-btn" style="display: none; flex: 1; background: #ef4444; color: white; border: none; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap;">⏹ Stop</button>
          </div>

          <div id="naukri-pill-text" style="background: rgba(30, 41, 59, 0.9); border: 1px solid rgba(148,163,184,0.16); border-radius: 8px; padding: 7px 9px; font-size: 12px; font-weight: 600; color: #f1f5f9; line-height: 1.35; word-break: break-word; flex-shrink: 0;"></div>

          <div id="naukri-pill-body" style="display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0;">
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; flex-shrink: 0;">
              <div style="background: rgba(30,41,59,0.75); border-radius: 7px; padding: 4px 2px; text-align: center;">
                <div style="font-size: 9px; color: #94a3b8; text-transform: uppercase;">Scan</div>
                <div id="naukri-pill-stat-scanned" style="font-size: 12px; font-weight: 700; color: #e2e8f0;">0</div>
              </div>
              <div style="background: rgba(16,185,129,0.14); border-radius: 7px; padding: 4px 2px; text-align: center;">
                <div style="font-size: 9px; color: #6ee7b7; text-transform: uppercase;">Appl</div>
                <div id="naukri-pill-stat-applied" style="font-size: 12px; font-weight: 700; color: #34d399;">0</div>
              </div>
              <div style="background: rgba(245,158,11,0.14); border-radius: 7px; padding: 4px 2px; text-align: center;">
                <div style="font-size: 9px; color: #fcd34d; text-transform: uppercase;">Save</div>
                <div id="naukri-pill-stat-saved" style="font-size: 12px; font-weight: 700; color: #fbbf24;">0</div>
              </div>
              <div style="background: rgba(100,116,139,0.18); border-radius: 7px; padding: 4px 2px; text-align: center;">
                <div style="font-size: 9px; color: #cbd5e1; text-transform: uppercase;">Skip</div>
                <div id="naukri-pill-stat-skipped" style="font-size: 12px; font-weight: 700; color: #cbd5e1;">0</div>
              </div>
            </div>

            <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase; color: #94a3b8; flex-shrink: 0;">Live Activity Log</div>
            <div id="naukri-pill-logs" style="flex: 1; min-height: 0; overflow-y: auto; background: rgba(2, 6, 23, 0.55); border: 1px solid rgba(148,163,184,0.12); border-radius: 8px; padding: 6px 8px;"></div>
          </div>
        </div>
      `;

      pill.querySelector('#naukri-pill-toggle-btn')?.addEventListener('click', () => {
        pillCollapsed = !pillCollapsed;
        applyPillPanelLayout(pill);
      });

      pill.querySelector('#naukri-pill-pause-btn')?.addEventListener('click', () => {
        isHalted = true;
        isRunning = false;
        showPausedFloatingPill();
        chrome.runtime.sendMessage({ action: 'PAUSE_AUTO_APPLY' }).catch(() => {});
      });

      pill.querySelector('#naukri-pill-stop-btn')?.addEventListener('click', () => {
        isHalted = true;
        isRunning = false;
        chrome.runtime.sendMessage({ action: 'STOP_AUTO_APPLY' }).catch(() => {});
        pill.remove();
      });

      pill.querySelector('#naukri-pill-close-btn')?.addEventListener('click', () => pill.remove());

      pill.querySelector('#naukri-pill-action-btn')?.addEventListener('click', () => {
        if (typeof pillActionHandler === 'function') pillActionHandler();
      });
    }

    applyPillPanelLayout(pill);

    const dotEl = pill.querySelector('#naukri-pill-dot');
    if (dotEl) {
      dotEl.style.background = dotColor;
      dotEl.style.boxShadow = `0 0 10px ${dotColor}`;
    }

    const textEl = pill.querySelector('#naukri-pill-text');
    if (textEl) textEl.textContent = text;

    const actionBtnEl = pill.querySelector('#naukri-pill-action-btn');
    if (actionBtnEl) {
      if (actionButton) {
        actionBtnEl.style.display = 'inline-block';
        actionBtnEl.style.background = actionButton.bg || '#10b981';
        actionBtnEl.textContent = actionButton.text;
        pillActionHandler = actionButton.onClick || null;
      } else {
        actionBtnEl.style.display = 'none';
        pillActionHandler = null;
      }
    }

    const pauseBtnEl = pill.querySelector('#naukri-pill-pause-btn');
    if (pauseBtnEl) pauseBtnEl.style.display = showPause ? 'inline-block' : 'none';

    const stopBtnEl = pill.querySelector('#naukri-pill-stop-btn');
    if (stopBtnEl) stopBtnEl.style.display = showStop ? 'inline-block' : 'none';

    const closeBtnEl = pill.querySelector('#naukri-pill-close-btn');
    if (closeBtnEl) closeBtnEl.style.display = showStop ? 'none' : 'inline-block';

    refreshPillMetricsAndLogs();

    if (isDone) {
      pillDoneTimer = setTimeout(() => {
        const cur = document.getElementById('naukri-auto-applier-pill');
        if (cur && cur.parentNode) cur.remove();
      }, 6000);
    }
  }

  function showPausedFloatingPill() {
    updateFloatingPill('⏸ Auto-Apply Paused — click Resume to continue.', {
      status: 'warning',
      showPause: false,
      showStop: true,
      actionButton: {
        text: '▶ Resume',
        bg: '#10b981',
        onClick: () => {
          chrome.runtime.sendMessage({ action: 'RESUME_AUTO_APPLY' }).catch(() => {});
        }
      }
    });
  }

  function showCaptchaPillNotice() {
    window._naukriCaptchaPaused = true;
    updateFloatingPill('⚠️ CAPTCHA detected! Solve it or click Resume.', {
      status: 'warning',
      showPause: false,
      actionButton: {
        text: '▶ Resume',
        bg: '#10b981',
        onClick: () => {
          window._naukriManualResume = true;
          hideCaptchaPillNotice();
        }
      },
      showStop: true
    });
  }

  function hideCaptchaPillNotice() {
    const wasCaptcha = Boolean(window._naukriCaptchaPaused);
    window._naukriCaptchaPaused = false;
    updateFloatingPill(wasCaptcha ? '✅ CAPTCHA cleared! Continuing...' : '▶️ Resuming Auto-Apply...', {
      status: 'success',
      showPause: true,
      showStop: true
    });
  }

  function removeFloatingPill() {
    const pill = document.getElementById('naukri-auto-applier-pill');
    if (pill) pill.remove();
    const oldBtn = document.getElementById('naukri-standalone-auto-apply-btn');
    if (oldBtn) oldBtn.remove();
  }

  function sendRuntimeMessage(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (resp) => {
          void chrome.runtime.lastError;
          resolve(resp || null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function log(message, type = 'info') {
    console.log(`[Naukri Auto-Applier] ${message}`);
    pillActivityLogs.push({
      timestamp: new Date().toLocaleTimeString(),
      message,
      type
    });
    if (pillActivityLogs.length > 80) pillActivityLogs = pillActivityLogs.slice(-80);
    chrome.runtime.sendMessage({ action: 'APPEND_LOG', message, logType: type }).catch(() => {});
    if (isRunning && !isHalted) {
      updateFloatingPill(message);
    } else {
      refreshPillMetricsAndLogs();
    }
  }

  function isRecommendedJobsPage() {
    const p = (window.location.pathname || '').toLowerCase();
    return p.includes('/recommendedjobs') || p.includes('/recommended-jobs');
  }

  function findHeaderJobsUrl() {
    try {
      const headerLinks = Array.from(document.querySelectorAll('header a, nav a, [class*="nI-gNb"] a, a[title*="Recommended" i]'));
      const recLink = headerLinks.find((a) => {
        const href = (a.href || a.getAttribute('href') || '').toLowerCase();
        const txt = (a.textContent || '').replace(/\d+/g, '').trim().toLowerCase();
        const title = (a.getAttribute('title') || '').toLowerCase();
        return href.includes('recommendedjobs') || title.includes('recommended jobs') || (txt === 'jobs' && href.includes('naukri.com'));
      });
      if (recLink && recLink.href && /^https?:\/\//i.test(recLink.href) && recLink.href.toLowerCase().includes('recommendedjobs')) {
        return recLink.href;
      }
    } catch (_) {}
    return 'https://www.naukri.com/mnjuser/recommendedjobs';
  }

  // Extract ID from card or link
  function extractJobId(card) {
    if (!card) return null;
    let id =
      card.getAttribute('data-job-id') ||
      card.getAttribute('data-jobid') ||
      card.getAttribute('data-id') ||
      card.querySelector('[data-job-id]')?.getAttribute('data-job-id') ||
      card.getAttribute('id');
    if (id && !/^(root|app|tuple|card)$/i.test(id)) return id;

    const link = card.querySelector('a.title[href], a[href*="job-listings"], a[href*="job-desc"]') ||
                 card.closest('a[href*="job-listings"], a[href*="job-desc"]');
    if (link && link.href) {
      const match = link.href.match(/job-listings-.*?-(\d+)(?:\?|$)/i) || link.href.match(/-(\d{7,15})(?:\?|$)/);
      if (match && match[1]) return match[1];
      return link.href.split('?')[0];
    }
    return null;
  }

  function extractJobUrl(card, titleEl, jobId, title) {
    const candidates = [
      titleEl?.href,
      card?.querySelector('a[href*="job-listings"], a[href*="job-desc"], a.title[href], a[class*="title"][href], .row1 a[href], .jobTupleHeader a[href]')?.href,
      card?.closest?.('a[href*="job-listings"], a[href*="job-desc"]')?.href,
      card?.getAttribute?.('data-url'),
      card?.getAttribute?.('data-href')
    ];

    for (const raw of candidates) {
      if (!raw) continue;
      const str = String(raw).trim();
      if (!str || str === '#' || /^javascript:/i.test(str)) continue;
      if (/\/mnjuser\/recommendedjobs/i.test(str) && !/job-listings|job-desc/i.test(str)) continue;
      return str.startsWith('http') ? str : `https://www.naukri.com${str.startsWith('/') ? '' : '/'}${str}`;
    }

    const anyJobAnchor = Array.from(card?.querySelectorAll('a[href]') || []).find((a) => {
      const h = (a.href || '').toLowerCase();
      return h.includes('naukri.com') &&
             !h.includes('recommendedjobs') &&
             !/\/company-|\/reviews|ambitionbox|login|register/i.test(h);
    });
    if (anyJobAnchor?.href) return anyJobAnchor.href;

    if (jobId && /^\d{6,16}$/.test(String(jobId))) {
      const slug = String(title || 'job')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'job';
      return `https://www.naukri.com/job-listings-${slug}-${jobId}`;
    }

    return window.location.href;
  }

  function getJobCardsOnPage() {
    const cardSelectors = [
      '.srp-jobtuple-wrapper',
      'article.jobTuple',
      'div.jobTuple',
      'div.cust-job-tuple',
      'div.tuple',
      '[data-job-id]',
      'div.list > article'
    ];

    for (const sel of cardSelectors) {
      const found = Array.from(document.querySelectorAll(sel))
        .filter(el => el.offsetWidth > 0 && el.offsetHeight > 0);
      if (found.length > 0) {
        return found.filter(el => !found.some(other => other !== el && other.contains(el)));
      }
    }

    // Fallback for Naukri Recommended Jobs React variants with per-card checkboxes
    if (isRecommendedJobsPage()) {
      const checkboxes = Array.from(document.querySelectorAll('input[type="checkbox"], [role="checkbox"]'));
      const derived = [];
      for (const cb of checkboxes) {
        const host = cb.closest('article, [data-job-id], [class*="tuple" i], [class*="jobCard" i], [class*="job-card" i], section > div > div');
        if (!host || host.offsetWidth <= 0 || host.offsetHeight <= 0) continue;
        const txt = (host.innerText || '').toLowerCase();
        if (!/\b(\d+\s*-\s*\d+\s*yrs?|yrs?|fresher|reviews)\b/i.test(txt)) continue;
        if (!derived.includes(host)) derived.push(host);
      }
      if (derived.length > 0) {
        return derived.filter(el => !derived.some(other => other !== el && other.contains(el)));
      }
    }

    return [];
  }

  // Synchronize clicked card with detail pane / drawer
  async function waitForJobDetails(card, maxWaitMs = 3000) {
    const start = Date.now();
    await sleep(350);

    while (Date.now() - start < maxWaitMs) {
      const drawer = window.NaukriFormFiller?.getActiveContainer();
      if (drawer) return drawer;

      const desc = document.querySelector('.jd-description, .job-desc, [class*="job-description"], .styles_job-desc-container__');
      if (desc && desc.textContent.trim().length > 30) return desc;

      await sleep(150);
    }
    return document.querySelector('.jd-description, .job-desc');
  }

  // Inspect Apply Button type (Direct Apply vs Company Site)
  function inspectApplyButton(card, detailPane) {
    const scope = detailPane || card || document;

    const allButtons = Array.from(scope.querySelectorAll('button, a[role="button"], a.apply-button, a[class*="apply"]'))
      .filter(b => b.offsetWidth > 0 && b.offsetHeight > 0);

    // 1. Direct Apply / Easy Apply
    const directBtn = allButtons.find(b => {
      const txt = (b.textContent || b.value || '').toLowerCase().trim();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase().trim();
      return (
        txt === 'apply' ||
        txt === 'apply now' ||
        txt === 'easy apply' ||
        txt === 'quick apply' ||
        txt === 'apply on naukri' ||
        aria.includes('apply on naukri') ||
        b.id === 'apply-button' ||
        b.classList.contains('apply-button')
      );
    });

    if (directBtn) {
      return { type: 'direct_apply', element: directBtn };
    }

    // 2. Company External Site
    const companyBtn = allButtons.find(b => {
      const txt = (b.textContent || b.value || '').toLowerCase().trim();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase().trim();
      return (
        txt.includes('company site') ||
        txt.includes('employer website') ||
        txt.includes('apply on company') ||
        aria.includes('company site')
      );
    });

    if (companyBtn) {
      const url = companyBtn.href || (companyBtn.closest('a') ? companyBtn.closest('a').href : window.location.href);
      return { type: 'company_site', element: companyBtn, url };
    }

    // Also check on the job card itself
    const cardApplyBtn = card?.querySelector('.apply-button, button[id*="apply"], [class*="apply-button"]');
    if (cardApplyBtn) {
      return { type: 'direct_apply', element: cardApplyBtn };
    }

    return { type: 'direct_apply', element: null };
  }

  // Autonomous Form Wizard Runner
  async function executeApplicationWizard(profile, settings, isStandalone = false) {
    log('Waiting for Naukri application drawer to open...', 'info');

    // Wait up to 4.5 seconds for drawer, chatbot, or immediate confirmation to appear
    let container = null;
    const startWait = Date.now();
    while (Date.now() - startWait < 4500) {
      if (isHalted) return { success: false, reason: 'halted' };
      if (window.NaukriFormFiller?.isApplicationSubmitted()) {
        log('🎉 Confirmation detected: Application submitted successfully!', 'success');
        playAudioChime();
        return { success: true };
      }
      container = window.NaukriFormFiller?.getActiveContainer();
      if (container) break;
      await sleep(250);
    }

    if (!container || container === document.body || container === document.documentElement) {
      if (window.NaukriFormFiller?.isApplicationSubmitted()) {
        return { success: true };
      }
      log('✍️ Application drawer not detected. Keeping page open for manual review.', 'warning');
      playAudioChime();
      return { success: false, reason: 'unresolved_fields' };
    }

    const maxSteps = 12;
    let stepCount = 0;
    let stuckAttempts = 0;

    while (stepCount < maxSteps) {
      if (isHalted) return { success: false, reason: 'halted' };
      stepCount++;

      const prevContainer = container;
      if (window.NaukriFormFiller?.isApplicationSubmitted(document)) {
        log('🎉 Confirmation detected: Application submitted successfully!', 'success');
        playAudioChime();
        if (!isStandalone && prevContainer && prevContainer !== document.body) {
          window.NaukriFormFiller?.closeModal(prevContainer);
        }
        return { success: true };
      }

      const isDrawerOpen = (el) => {
        if (!el || el === document.body || !el.isConnected) return false;
        if (el.classList?.contains('chatbot_leftHide') || el.classList?.contains('chatbot_Hidden')) return false;
        const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
        return true;
      };

      const activeContainer = window.NaukriFormFiller?.getActiveContainer();
      const activeOpen = isDrawerOpen(activeContainer) ? activeContainer : null;
      const prevOpen = isDrawerOpen(prevContainer) ? prevContainer : null;
      container = activeOpen || prevOpen;

      if (!container || container === document.body) {
        if (prevContainer && prevContainer !== document.body) {
          // Drawer closed/collapsed (e.g. Naukri chatbot auto-CLOSE after final answer) — wait for confirmation
          const closePollStart = Date.now();
          while (Date.now() - closePollStart < 5000) {
            await sleep(350);
            if (window.NaukriFormFiller?.isApplicationSubmitted(document)) {
              log('🎉 Confirmation detected after drawer closed: Application submitted successfully!', 'success');
              playAudioChime();
              return { success: true };
            }
          }
        }
        log('✍️ Application drawer not detected. Keeping page open.', 'warning');
        return { success: false, reason: 'unresolved_fields' };
      }

      // Check CAPTCHA
      if (window.NaukriFormFiller?.checkCaptcha()) {
        playAudioChime();
        log('⚠️ Active CAPTCHA challenge detected! Please solve it on the page or click Resume.', 'warning');
        chrome.runtime.sendMessage({ action: 'NOTIFY_CAPTCHA' }).catch(() => {});
        showCaptchaPillNotice();

        let waitedMs = 0;
        const maxWaitMs = 60000; // 60-second safety timeout

        while (window.NaukriFormFiller?.checkCaptcha() && !isHalted && !window._naukriManualResume && waitedMs < maxWaitMs) {
          await sleep(2000);
          waitedMs += 2000;
          if (waitedMs % 10000 === 0) {
            log(`⏳ Waiting for CAPTCHA verification (${Math.round((maxWaitMs - waitedMs) / 1000)}s remaining)...`, 'info');
          }
        }

        window._naukriManualResume = false;
        hideCaptchaPillNotice();

        if (waitedMs >= maxWaitMs && window.NaukriFormFiller?.checkCaptcha()) {
          log('⚠️ CAPTCHA timed out after 60s. Auto-saving job to Saved Jobs so crawler can proceed.', 'warning');
          if (!isStandalone) window.NaukriFormFiller?.closeModal(container);
          return { success: false, reason: 'captcha_timeout' };
        } else {
          log('✅ CAPTCHA cleared! Continuing application wizard...', 'success');
        }
      }

      // Check success confirmation
      if (window.NaukriFormFiller?.isApplicationSubmitted(container)) {
        log('🎉 Confirmation detected: Application submitted successfully!', 'success');
        playAudioChime();
        await sleep(1200);
        if (!isStandalone) window.NaukriFormFiller?.closeModal(container);
        return { success: true };
      }

      // Reject disqualifying chatbot screening questions matching Negative Keywords
      // (e.g. "Are you comfortable working for US shift, 06.30 pm to 03.30 am IST")
      if (!isStandalone && settings?.blacklistKeywords && window.NaukriMatcher?.findBlacklistedKeyword && window.NaukriFormFiller?.getChatbotState) {
        const botState = window.NaukriFormFiller.getChatbotState(container);
        if (botState && !botState.awaitingBotResponse && botState.latestBotQuestion) {
          const qText = botState.latestBotQuestion;
          const asksDisqualifyingCondition = /\b(comfortable|willing|ready|open\s+to|flexible|agree|can\s+you\s+work|okay\s+with|ok\s+with|work(?:ing)?\s+(?:in|for|during)|shift\s+timings?|working\s+hours)\b/i.test(qText);
          if (asksDisqualifyingCondition) {
            const matchedKw = window.NaukriMatcher.findBlacklistedKeyword(qText, settings.blacklistKeywords);
            if (matchedKw) {
              log(`⏭️ Chatbot screening disqualified ("${matchedKw}"): "${qText.slice(0, 90)}"`, 'warning');
              window.NaukriFormFiller?.closeModal(container);
              return { success: false, reason: 'blacklist_question', matchedKeyword: matchedKw };
            }
          }
        }
      }

      // Fill current step fields (pass container)
      const fillRes = await window.NaukriFormFiller?.fillCurrentStep(profile, container);
      if (fillRes?.filled > 0) {
        log(`Step ${stepCount}: Auto-filled ${fillRes.filled} question(s).`, 'success');
        stuckAttempts = 0;
      }
      await humanDelay(settings?.stepDelayMs || 800);

      // If chatbot just submitted a text reply, wait for the next bot bubble or confirmation
      if (fillRes?.chatbotSent) {
        await sleep(1200);
        if (window.NaukriFormFiller?.isApplicationSubmitted(container)) {
          log('🎉 Confirmation detected: Application submitted successfully!', 'success');
          playAudioChime();
          await sleep(1000);
          if (!isStandalone) window.NaukriFormFiller?.closeModal(container);
          return { success: true };
        }
        continue;
      }

      // Check if mandatory questions remain unanswered before advancing/submitting
      if (window.NaukriFormFiller?.hasUnansweredQuestions && window.NaukriFormFiller.hasUnansweredQuestions(container)) {
        log('✍️ Screening questions require your input. Keeping drawer open for you to answer.', 'warning');
        playAudioChime();
        // NEVER call closeModal! Leave the drawer open for user to answer and submit!
        return { success: false, reason: 'unresolved_fields' };
      }

      // Advance or Submit
      const advRes = await window.NaukriFormFiller?.advanceOrSubmit(container);

      if (advRes?.action === 'unresolved') {
        log('✍️ Screening questions require your input. Keeping drawer open for you to answer.', 'warning');
        playAudioChime();
        // NEVER call closeModal! Leave the drawer open for user to answer and submit!
        return { success: false, reason: 'unresolved_fields' };
      }

      if (advRes?.action === 'submitted') {
        log('⚡ Clicked Submit Application button!', 'info');
        // Poll for submission confirmation (in container OR document after auto-close) for up to 5 seconds
        const pollStart = Date.now();
        while (Date.now() - pollStart < 5000) {
          await sleep(400);
          if (window.NaukriFormFiller?.isApplicationSubmitted(container) ||
              window.NaukriFormFiller?.isApplicationSubmitted(document)) {
            log('🎉 Confirmation detected: Application submitted successfully!', 'success');
            playAudioChime();
            if (!isStandalone) window.NaukriFormFiller?.closeModal(container);
            return { success: true };
          }
        }
        stuckAttempts = 0;
      } else if (advRes?.action === 'advanced') {
        log('Advanced to next step...', 'info');
        if (container?.dataset) delete container.dataset.lastAnsweredBotQ;
        await sleep(1500);
        stuckAttempts = 0;
      } else {
        if (fillRes?.filled > 0) {
          log('Question answered. Waiting for next step or submit button...', 'info');
          stuckAttempts = 0;
          await sleep(1500);
        } else {
          stuckAttempts++;
          if (stuckAttempts >= 3) {
            log('✍️ Wizard could not resolve all required fields automatically. Keeping drawer open.', 'warning');
            playAudioChime();
            // NEVER call closeModal! Leave the drawer open for user to answer and submit!
            return { success: false, reason: 'unresolved_fields' };
          }
          await sleep(1200);
        }
      }
    }

    if (window.NaukriFormFiller?.isApplicationSubmitted()) {
      if (!isStandalone) window.NaukriFormFiller?.closeModal();
      return { success: true };
    }

    // Do NOT closeModal on failure! Keep drawer open!
    return { success: false, reason: 'unresolved_fields' };
  }

  // Process a single job card tuple
  async function processJobTuple(card, profile, settings, activeQuery = '') {
    if (isHalted) return 'halted';

    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const originalBorder = card.style.border;
    card.style.border = '2px solid #059669';
    card.style.borderRadius = '8px';

    const jobId = extractJobId(card);
    if (jobId && processedJobIds.has(String(jobId))) {
      card.style.border = originalBorder;
      return 'already_processed';
    }

    // Mark processed only after evaluation finishes (so pausing mid-card won't permanently skip it)
    const markDone = async (outcome) => {
      if (jobId && outcome !== 'halted' && outcome !== 'retry') {
        await persistProcessedJobId(jobId);
      }
      card.style.border = outcome === 'applied' ? '2px solid #10b981' : originalBorder;
      return outcome;
    };

    // Extract Card Attributes (prefer full `title` attribute when visible text is truncated with `...`)
    const titleEl = card.querySelector('a.title, .title, h2.title, p.title, [class*="job-title" i], [class*="jobTitle" i]');
    const title = (titleEl?.getAttribute?.('title') || titleEl?.textContent || '').trim();

    const compEl = card.querySelector('a.comp-name, .subTitle, [class*="comp-name" i], [class*="companyName" i], .companyInfo a');
    const company = (compEl?.getAttribute?.('title') || compEl?.textContent || '').trim();

    const expEl = card.querySelector('.exp-wrap span.exp, li.experience span, li.experience, .expwdth, [class*="expwdth" i], [class*="experience" i], span.ni-job-tuple-icon-experience');
    const expText = (expEl?.textContent || '').trim();

    const salEl = card.querySelector('.sal-wrap span.sal, li.salary span, li.salary, .salwdth, [class*="salwdth" i], [class*="salary" i], span.ni-job-tuple-icon-salary');
    const salaryText = (salEl?.textContent || '').trim();

    const locEl = card.querySelector('.loc-wrap span.loc, li.location span, li.location, .locWdth, .locwdth, [class*="locWdth" i], [class*="loc-wrap" i] span, [class*="location" i], span.ni-job-tuple-icon-location');
    const location = (locEl?.textContent || '').trim();

    const descEl = card.querySelector('.job-desc, div[class*="job-desc" i], [class*="description" i], ul.tags-gt');
    const cardDesc = (descEl?.getAttribute?.('title') || descEl?.textContent || '').trim();

    const postDayEl = card.querySelector('.job-post-day, [class*="job-post-day" i]');
    const postDayText = (postDayEl?.textContent || '').trim();

    const attrTitlesText = Array.from(card.querySelectorAll('[title]'))
      .map(el => el.getAttribute('title') || '')
      .filter(Boolean)
      .join(' ');
    const cardRawText = (card.innerText || card.textContent || '').trim();
    const companyCandidates = [
      company,
      ...Array.from(card.querySelectorAll('[class*="company" i], [class*="comp-name" i], [class*="posted" i], [class*="hiring" i], .subTitle'))
        .map(el => (el.getAttribute?.('title') || el.textContent || '').trim())
    ].filter(Boolean);
    const postedByMatch = cardRawText.match(/(?:posted\s+by|hiring\s+by|recruiter\s*[:\-])\s+([^\n|•]{2,60})/i);
    if (postedByMatch?.[1]) companyCandidates.push(postedByMatch[1].trim());

    const jobUrl = extractJobUrl(card, titleEl, jobId, title);

    log(`🔍 Inspecting: "${title}" at "${company}" (${location})`, 'info');

    // Quick card-level Already Applied / Already Saved check before opening detail tab
    const normCardUrl = normUrlKey(jobUrl);
    if ((jobId && knownAppliedIds.has(String(jobId))) || (normCardUrl && knownAppliedUrls.has(normCardUrl))) {
      log(`ℹ️ Already applied previously: "${title}" at "${company}".`, 'info');
      await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'already_applied' } });
      return markDone('skipped');
    }
    if ((jobId && knownSavedStaticIds.has(String(jobId))) || (normCardUrl && knownSavedStaticUrls.has(normCardUrl))) {
      log(`ℹ️ Already in Saved Jobs: "${title}" at "${company}".`, 'info');
      await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'already_saved' } });
      return markDone('skipped');
    }

    const cardAppliedBadge = card.querySelector('.already-applied, [id*="already-applied"], [class*="already-applied" i], span[class*="applied" i], button[class*="applied" i]');
    if (cardAppliedBadge && /^(applied|already applied)$/i.test((cardAppliedBadge.textContent || '').trim())) {
      log(`ℹ️ Already applied to "${title}" at "${company}".`, 'info');
      await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'already_applied' } });
      return markDone('skipped');
    }

    // =========================================================================
    // RECRUITER CONTACT EXTRACTION (PHONE / GMAIL / CORPORATE EMAIL)
    // =========================================================================
    const fullSnippet = `${title} \n ${company} \n ${cardDesc} \n ${attrTitlesText} \n ${cardRawText}`;
    const contactInfo = window.NaukriMatcher?.extractRecruiterContact(fullSnippet) || { hasContact: false };

    if (contactInfo.hasContact) {
      log(`📞 Direct Recruiter Contact Detected: ${contactInfo.summary}`, 'success');
      playAudioChime();
    }

    // =========================================================================
    // MULTI-TIER FILTER EVALUATION
    // =========================================================================

    // 1. AI Gig & Micro-Task Spam Shield
    if (settings.blockAiSpam !== false && window.NaukriMatcher) {
      const spamCheck = window.NaukriMatcher.isAiGigSpam(title, company, cardDesc);
      if (spamCheck.isSpam) {
        log(`⏭️ Skipped AI/Gig Spam: "${title}" (${spamCheck.reason})`, 'warning');
        if (contactInfo.hasContact && settings.saveContactJobs !== false) {
          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [AI Tagged]`, contactInfo }
          });
        } else {
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'ai_spam' } });
        }
        return markDone('skipped');
      }
    }

    // 2. Title Relevance Filter (matches active role query first, falling back to full targetJobQuery)
    if (settings.matchTitleRelevance !== false && window.NaukriMatcher) {
      const queryToCheck = activeQuery || settings.targetJobQuery;
      const isRelevant = window.NaukriMatcher.checkTitleRelevance(title, queryToCheck);
      if (!isRelevant) {
        log(`⏭️ Skipped (Title Irrelevant): "${title}" for target "${queryToCheck}"`, 'warning');
        if (contactInfo.hasContact && settings.saveContactJobs !== false) {
          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [Irrelevant Title]`, contactInfo }
          });
        } else {
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'title_relevance' } });
        }
        return markDone('skipped');
      }
    }

    // 3. Blocked Company / Consultancy List (check card company, subtitle & "Posted by" text)
    if (settings.blockedCompanies && window.NaukriMatcher) {
      const matchedBlockedCo = companyCandidates.find(c => window.NaukriMatcher.isCompanyBlocked(c, settings.blockedCompanies));
      if (matchedBlockedCo) {
        log(`⏭️ Skipped (Blocked Company/Consultancy): "${matchedBlockedCo}"`, 'warning');
        await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'company' } });
        return markDone('skipped');
      }
    }

    // 4. Strict Location Matching
    if (settings.strictLocation && window.NaukriMatcher) {
      const isLocMatch = window.NaukriMatcher.checkLocationMatch(location, settings.targetLocation);
      if (!isLocMatch) {
        log(`⏭️ Skipped (Outside Target City): "${location}" vs "${settings.targetLocation}"`, 'warning');
        if (contactInfo.hasContact && settings.saveContactJobs !== false) {
          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [Outside City]`, contactInfo }
          });
        } else {
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'location' } });
        }
        return markDone('skipped');
      }
    }

    // 5. Negative Keywords Blacklist
    if (settings.blacklistKeywords && window.NaukriMatcher) {
      const matchedBadKw = window.NaukriMatcher.findBlacklistedKeyword
        ? window.NaukriMatcher.findBlacklistedKeyword(fullSnippet, settings.blacklistKeywords)
        : (window.NaukriMatcher.isBlacklisted(fullSnippet, settings.blacklistKeywords) ? 'blacklist' : null);
      if (matchedBadKw) {
        log(`⏭️ Skipped (Negative Keyword "${matchedBadKw}" in job text): "${title}"`, 'warning');
        await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'blacklist' } });
        return markDone('skipped');
      }
    }

    // 6. Experience Matching
    if (window.NaukriMatcher) {
      const parsedExp = window.NaukriMatcher.parseExperienceRequirement(title, cardDesc, expText);
      if (parsedExp !== null && settings.userYearsExp !== undefined) {
        if (parsedExp > Number(settings.userYearsExp)) {
          log(`⏭️ Skipped (Requires ${parsedExp}+ years exp): "${title}"`, 'warning');
          if (contactInfo.hasContact && settings.saveContactJobs !== false) {
            await sendRuntimeMessage({
              action: 'SAVE_JOB',
              job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [Higher Exp: ${parsedExp}Y]`, contactInfo }
            });
          } else {
            await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'experience' } });
          }
          return markDone('skipped');
        }
      } else if (parsedExp === null && settings.unlistedExpAction === 'skip') {
        log(`⏭️ Skipped (Unlisted experience requirement): "${title}"`, 'warning');
        await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'experience' } });
        return markDone('skipped');
      } else if (parsedExp === null && settings.unlistedExpAction === 'save') {
        log(`📋 Saved (Unlisted experience requirement): "${title}"`, 'info');
        const reason = contactInfo.hasContact
          ? `Unlisted Experience + 📞 Direct Contact: ${contactInfo.summary}`
          : 'Unlisted Experience (Manual Review)';
        await sendRuntimeMessage({
          action: 'SAVE_JOB',
          job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason, contactInfo }
        });
        return markDone('saved');
      }
    }

    // 7. Salary Floor Matching
    if (settings.minMonthlySalary && window.NaukriMatcher) {
      const salParsed = window.NaukriMatcher.parseMonthlySalary(salaryText);
      if (salParsed && salParsed.maxMonthly && salParsed.maxMonthly < Number(settings.minMonthlySalary)) {
        log(`⏭️ Skipped (Salary below ₹${settings.minMonthlySalary}/mo): "${salaryText}"`, 'warning');
        if (contactInfo.hasContact && settings.saveContactJobs !== false) {
          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [Below Salary Floor]`, contactInfo }
          });
        } else {
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'salary' } });
        }
        return markDone('skipped');
      }
    }

    // 8. Job Freshness / Posting Age Filter (use explicit post-day badge first, avoid marketing prose)
    if (settings.jobFreshness && settings.jobFreshness !== 'all' && window.NaukriMatcher?.parseJobAgeDays) {
      const postAgeDays = window.NaukriMatcher.parseJobAgeDays(postDayText || cardRawText);
      const maxAgeDays = Number(settings.jobFreshness);
      if (postAgeDays !== null && !isNaN(maxAgeDays) && postAgeDays > maxAgeDays) {
        log(`⏭️ Skipped (Stale Post: ~${postAgeDays}d old > max ${maxAgeDays}d): "${title}"`, 'warning');
        if (contactInfo.hasContact && settings.saveContactJobs !== false) {
          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: `📞 Direct Contact (${contactInfo.summary}) [Stale Post: ${postAgeDays}D]`, contactInfo }
          });
        } else {
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'freshness' } });
        }
        return markDone('skipped');
      }
    }

    // =========================================================================
    // APPLY BUTTON INSPECTION (DIRECT APPLY VS COMPANY EXTERNAL SITE)
    // =========================================================================
    const applyInfo = inspectApplyButton(card);

    if (applyInfo.type === 'company_site') {
      log(`📋 External Company Site Listing -> Saving to Saved Jobs.`, 'info');
      const reasonText = contactInfo.hasContact
        ? `External Site + 📞 Direct Contact: ${contactInfo.summary}`
        : 'External Company Site';

      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: jobId, title, company, location, salary: salaryText, url: applyInfo.url || jobUrl, reason: reasonText, contactInfo }
      });
      return markDone('saved');
    }

    // Direct Apply on Naukri
    if (applyInfo.type === 'direct_apply') {
      if (applyInfo.element) {
        // Inline Apply button present directly on the card
        log(`⚡ Triggering Inline Apply on Naukri...`, 'info');
        window.NaukriFormFiller?.triggerHumanClick(applyInfo.element);

        const wizardResult = await executeApplicationWizard(profile, settings);

        if (wizardResult.success) {
          log(`🎉 Successfully applied to "${title}" at "${company}"!`, 'success');
          await sendRuntimeMessage({
            action: 'JOB_APPLIED',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, appliedVia: 'Inline Wizard', contactInfo }
          });
          return markDone('applied');
        } else if (wizardResult.reason === 'halted') {
          return markDone('halted');
        } else if (wizardResult.reason === 'blacklist_question') {
          log(`⏭️ Skipped via chatbot screening (Negative Keyword "${wizardResult.matchedKeyword}"): "${title}"`, 'warning');
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'blacklist' } });
          return markDone('skipped');
        } else {
          // OPPORTUNITY PROTECTION: Auto-save incomplete applications so candidate never loses opportunity
          const failReason = wizardResult.reason === 'unresolved_fields' ? 'Unresolved Screening Questions' :
                             wizardResult.reason === 'max_steps_exceeded' ? 'Multi-Step Limit' :
                             (wizardResult.reason || 'Manual Review Required');

          log(`⚠️ Could not auto-complete "${title}" (${failReason}).`, 'warning');
          log(`📋 Auto-saving to "Saved Jobs" for manual completion so opportunity is not lost!`, 'info');

          const saveReason = contactInfo.hasContact
            ? `⚠️ Incomplete: ${failReason} + 📞 Direct Contact: ${contactInfo.summary}`
            : `⚠️ Incomplete: ${failReason}`;

          await sendRuntimeMessage({
            action: 'SAVE_JOB',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: saveReason, contactInfo }
          });
          return markDone('saved');
        }
      } else {
        // Card tuple requires opening the full job details page to click the blue Apply button
        log(`⚡ Card requires full details page apply -> Opening detail tab to click Apply...`, 'info');

        const detailResult = await sendRuntimeMessage({
          action: 'APPLY_JOB_IN_TAB',
          job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, contactInfo },
          settings
        }) || { status: 'saved', reason: 'no_response' };

        if (detailResult.reason === 'halted') {
          return markDone('halted');
        } else if (detailResult.reason === 'tab_create_failed') {
          return markDone('retry');
        } else if (detailResult.status === 'applied') {
          log(`🎉 Successfully applied to "${title}" at "${company}" via detail page!`, 'success');
          return markDone('applied');
        } else if (detailResult.status === 'skipped') {
          log(`ℹ️ Listing skipped: "${title}" (${detailResult.reason || 'Already Applied'})`, 'info');
          return markDone('skipped');
        } else {
          log(`📋 Listing saved: "${title}" (${detailResult.reason || 'Manual Review'})`, 'info');
          return markDone('saved');
        }
      }
    }

    return markDone('skipped');
  }

  // ===========================================================================
  // IN-PAGE FILTER SYNCHRONIZATION (DOM-LEVEL RESILIENCE)
  // ===========================================================================
  async function syncPageFilters(settings) {
    if (!settings) return false;

    // 1. Freshness Filter Sync (e.g., '1', '3', '7', '15', '30')
    if (settings.jobFreshness && settings.jobFreshness !== 'all') {
      try {
        // Wait briefly for #filter-freshness to mount past "Loading filters" skeleton
        let freshnessBtn = document.getElementById('filter-freshness');
        const waitStart = Date.now();
        while (!freshnessBtn && Date.now() - waitStart < 4000) {
          if (isHalted) return false;
          await sleep(250);
          freshnessBtn = document.getElementById('filter-freshness');
        }

        if (freshnessBtn) {
          const btnText = (freshnessBtn.textContent || freshnessBtn.getAttribute('title') || '').trim().toLowerCase();
          const targetDays = String(settings.jobFreshness).trim();
          const expectedLabel = targetDays === '1' ? '1 day' : `${targetDays} days`;

          if (!btnText.includes(expectedLabel)) {
            log(`🔄 Synchronizing Freshness filter in UI to Last ${targetDays} day(s)...`, 'info');
            freshnessBtn.click();

            // Wait for lazy-mounted #filter-freshness-menu option
            let opt = null;
            const optStart = Date.now();
            while (!opt && Date.now() - optStart < 1500) {
              await sleep(150);
              opt = document.querySelector(`a[data-id="filter-freshness-${targetDays}"]`);
            }

            if (opt) {
              opt.click();
              await sleep(2200); // Allow React to re-fetch and render filtered listings
              log(`✅ Freshness filter applied in UI: Last ${targetDays} day(s).`, 'success');
              return true;
            } else {
              freshnessBtn.click(); // Close dropdown if option not matched
            }
          }
        }
      } catch (err) {
        console.warn('[Applier] Freshness sync error:', err);
      }
    }
    return false;
  }

  // ===========================================================================
  // RECOMMENDED JOBS ("Jobs" TAB -> 6 RECOMMENDATION FEEDS)
  // ===========================================================================
  const RECOMMENDED_TABS = [
    { key: 'applies', label: 'Applies', pattern: /^applies(?:\s*\(\s*\d+\s*\))?$/i },
    { key: 'handpicked', label: 'Handpicked for you', pattern: /^handpicked(?:\s+for\s+you)?(?:\s*\(\s*\d+\s*\))?$/i },
    { key: 'searches', label: 'Searches', pattern: /^searches(?:\s*\(\s*\d+\s*\))?$/i },
    { key: 'profile', label: 'Profile', pattern: /^profile(?:\s*\(\s*\d+\s*\))?$/i },
    { key: 'preferences', label: 'Preferences', pattern: /^preferences(?:\s*\(\s*\d+\s*\))?$/i },
    { key: 'you_might_like', label: 'You might like', pattern: /^you\s+might\s+like(?:\s*\(\s*\d+\s*\))?$/i }
  ];

  function findRecommendedTabBar() {
    const containers = Array.from(document.querySelectorAll('[role="tablist"], ul, nav, div'))
      .filter((el) => {
        if (el.offsetWidth <= 0 || el.offsetHeight <= 0 || el.offsetHeight > 160) return false;
        if (el.closest('header, [class*="nI-gNb"]')) return false;
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 20 || txt.length > 350) return false;
        let matches = 0;
        if (/\bapplies\b/i.test(txt)) matches++;
        if (/\bhandpicked\b/i.test(txt)) matches++;
        if (/\bsearches\b/i.test(txt)) matches++;
        if (/\bprofile\b/i.test(txt)) matches++;
        if (/\bpreferences\b/i.test(txt)) matches++;
        if (/\byou\s+might\s+like\b/i.test(txt)) matches++;
        return matches >= 3;
      });

    if (containers.length === 0) return null;
    // Pick the innermost/smallest matching container so it never includes outer sections
    return containers.find(c => !containers.some(other => other !== c && c.contains(other))) || containers[containers.length - 1];
  }

  function findRecommendedTabElement(tabDef, tabBar) {
    const scope = tabBar || document;
    const candidates = Array.from(scope.querySelectorAll('[role="tab"], button, a, li, div, span'))
      .filter((el) => {
        if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
        if (!tabBar && el.closest('header, [class*="nI-gNb"], .srp-jobtuple-wrapper, article.jobTuple, .jobTuple, [data-job-id]')) {
          return false;
        }
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        return txt.length > 0 && txt.length <= 45 && tabDef.pattern.test(txt);
      });

    if (candidates.length === 0) return null;
    // Prefer deepest element matching exact label (avoid container wrappers)
    const leaf = candidates.find(c => !candidates.some(other => other !== c && c.contains(other)));
    return leaf || candidates[candidates.length - 1];
  }

  function getFirstCardSignature() {
    const cards = getJobCardsOnPage();
    if (!cards.length) return '';
    const first = cards[0];
    const id = extractJobId(first) || '';
    const t = (first.querySelector('a.title, .title, [class*="title"]')?.textContent || '').trim();
    return `${cards.length}|${id}|${t}`;
  }

  async function runRecommendedJobsSession() {
    if (isRunning) return;
    isRunning = true;
    isHalted = false;

    await loadProcessedJobIds();

    const data = await chrome.storage.local.get(['autoApplySession', 'userProfile']);
    const session = data.autoApplySession;
    const profile = data.userProfile || {};

    if (!session || !session.isRunning || session.isPaused) {
      isRunning = false;
      return;
    }

    const settings = session.settings || {};
    const maxJobs = settings.maxJobsPerSession || 25;
    const targetQuery = settings.targetJobQuery || 'Data Analyst, MIS Analyst, BI Analyst';

    log('🧭 Recommended Jobs page loaded! Waiting for recommendation tabs...', 'info');

    // Wait up to 9s for Recommended Jobs tab bar or job cards to hydrate
    const hydrateStart = Date.now();
    let tabBar = null;
    while (Date.now() - hydrateStart < 9000) {
      if (isHalted) {
        isRunning = false;
        return;
      }
      tabBar = findRecommendedTabBar();
      if (tabBar && getJobCardsOnPage().length > 0) break;
      await sleep(350);
    }

    const startTabIndex = Math.max(0, session.recommendedTabIndex || 0);

    for (let tabIdx = startTabIndex; tabIdx < RECOMMENDED_TABS.length; tabIdx++) {
      if (isHalted) break;

      const capData = await chrome.storage.local.get(['autoApplySession']);
      const curApplied = capData.autoApplySession?.stats?.applied || 0;
      const curMaxJobs = capData.autoApplySession?.settings?.maxJobsPerSession || maxJobs;
      if (curApplied >= curMaxJobs) {
        log(`🎯 Target reached: Applied to ${curApplied} jobs! Completing session.`, 'success');
        playAudioChime();
        chrome.runtime.sendMessage({ action: 'SESSION_COMPLETED' }).catch(() => {});
        updateFloatingPill(`Done! Applied to ${curApplied} jobs.`, true);
        isRunning = false;
        return;
      }

      const tabDef = RECOMMENDED_TABS[tabIdx];
      tabBar = findRecommendedTabBar();
      const tabEl = findRecommendedTabElement(tabDef, tabBar);

      if (!tabEl) {
        log(`ℹ️ Recommended tab "${tabDef.label}" not found on page. Moving to next tab...`, 'info');
        continue;
      }

      const tabLabel = (tabEl.innerText || tabEl.textContent || tabDef.label).replace(/\s+/g, ' ').trim();
      const countMatch = tabLabel.match(/\((\d+)\)/);
      if (countMatch && Number(countMatch[1]) === 0) {
        log(`⏭️ Skipping "${tabLabel}" (0 jobs listed).`, 'info');
        continue;
      }

      const prevSig = getFirstCardSignature();
      const isAlreadySelected =
        tabEl.getAttribute('aria-selected') === 'true' ||
        /active|selected|current/i.test(String(tabEl.className || ''));

      log(`📑 Switching to Recommended tab (${tabIdx + 1}/${RECOMMENDED_TABS.length}): "${tabLabel}"...`, 'info');

      if (!isAlreadySelected || tabIdx > startTabIndex) {
        tabEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (window.NaukriFormFiller?.triggerHumanClick) {
          window.NaukriFormFiller.triggerHumanClick(tabEl);
        } else if (typeof tabEl.click === 'function') {
          tabEl.click();
        }
        await sleep(500);

        // Wait up to 4.5s for tab content to update / shimmer to clear
        const tabLoadStart = Date.now();
        while (Date.now() - tabLoadStart < 4500) {
          if (isHalted) break;
          const shimmer = document.querySelector('[class*="shimmer" i], [class*="loader" i], [class*="spinner" i]');
          const curSig = getFirstCardSignature();
          if (curSig && curSig !== prevSig && !shimmer) {
            await sleep(450);
            break;
          }
          if (!shimmer && curSig && Date.now() - tabLoadStart >= 1800) {
            break;
          }
          await sleep(300);
        }
      } else {
        await sleep(600);
      }

      const visitedCardsInTab = new WeakSet();
      const MAX_SCROLL_PASSES = 15;

      for (let pass = 0; pass < MAX_SCROLL_PASSES; pass++) {
        if (isHalted) break;

        const cards = getJobCardsOnPage();
        const unseen = cards.filter(c => !visitedCardsInTab.has(c));

        if (pass === 0 && cards.length === 0) {
          log(`ℹ️ No job cards shown under "${tabLabel}". Moving to next tab.`, 'info');
          break;
        }

        for (const card of unseen) {
          if (isHalted) break;
          visitedCardsInTab.add(card);

          const curData = await chrome.storage.local.get(['autoApplySession']);
          const totalApplied = curData.autoApplySession?.stats?.applied || 0;
          const liveMaxJobs = curData.autoApplySession?.settings?.maxJobsPerSession || maxJobs;
          if (totalApplied >= liveMaxJobs) {
            log(`🎯 Target reached: Applied to ${totalApplied} jobs! Completing session.`, 'success');
            playAudioChime();
            chrome.runtime.sendMessage({ action: 'SESSION_COMPLETED' }).catch(() => {});
            updateFloatingPill(`Done! Applied to ${totalApplied} jobs.`, true);
            isRunning = false;
            return;
          }

          try {
            const liveSettings = curData.autoApplySession?.settings || settings;
            const liveQuery = liveSettings.targetJobQuery || targetQuery;
            const result = await processJobTuple(card, profile, liveSettings, liveQuery);
            if (result !== 'already_processed') {
              await humanDelay(liveSettings.stepDelayMs || 1200);
            }
          } catch (cardErr) {
            console.error('[Applier] Error processing recommended card:', cardErr);
            log('⚠️ Skipping recommended card due to DOM parsing error. Continuing...', 'warning');
          }
        }

        if (isHalted) break;

        // Scroll down or click Load More / Next inside this tab to fetch any remaining cards
        try {
          window.scrollTo({ top: document.body.scrollHeight - 250, behavior: 'smooth' });
        } catch (_) {}
        await sleep(1400);

        let moreCardsAppeared = getJobCardsOnPage().some(c => !visitedCardsInTab.has(c));
        if (!moreCardsAppeared) {
          const loadMoreBtn = Array.from(document.querySelectorAll('button, a')).find((el) => {
            if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
            if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
            if (el.closest('header, nav, aside, [class*="preference" i], [class*="sidebar" i], [class*="right" i], .srp-jobtuple-wrapper, article.jobTuple, .jobTuple, [data-job-id]')) return false;
            const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (txt.includes('previous')) return false;
            return /^(load\s*more|show\s*more|next(?:\s*page)?(?:\s*[›»>])?)$/.test(txt);
          });
          if (loadMoreBtn) {
            const beforeCount = getJobCardsOnPage().length;
            window.NaukriFormFiller?.triggerHumanClick(loadMoreBtn);
            await sleep(1800);
            const afterCards = getJobCardsOnPage();
            moreCardsAppeared = afterCards.length > beforeCount || afterCards.some(c => !visitedCardsInTab.has(c));
          }
        }

        if (!moreCardsAppeared) break;
      }

      // Persist progress through background session mutex so pause/resume continues from the next tab
      if (!isHalted) {
        await sendRuntimeMessage({
          action: 'UPDATE_SESSION_FIELDS',
          recommendedTabIndex: tabIdx + 1
        });
      }
    }

    if (isHalted) {
      isRunning = false;
      return;
    }

    log('🎉 Finished scanning all 6 Recommended Jobs tabs! Completing session...', 'success');
    chrome.runtime.sendMessage({ action: 'RECOMMENDED_JOBS_FINISHED' }).catch(() => {});
    updateFloatingPill('🎉 Search & Recommended Jobs Finished!', true);
    isRunning = false;
  }

  // ===========================================================================
  // MAIN CRAWLER LOOP
  // ===========================================================================
  async function runCrawlSession() {
    if (isRecommendedJobsPage()) {
      return runRecommendedJobsSession();
    }
    if (isRunning) return;
    isRunning = true;
    isHalted = false;

    await loadProcessedJobIds();

    const data = await chrome.storage.local.get(['autoApplySession', 'userProfile']);
    const session = data.autoApplySession;
    const profile = data.userProfile || {};

    if (!session || !session.isRunning || session.isPaused) {
      isRunning = false;
      return;
    }

    const settings = session.settings || {};
    const maxJobs = settings.maxJobsPerSession || 25;
    const activeQuery = (session.queryQueue && session.queryQueue[session.currentQueryIndex]) || settings.targetJobQuery;

    // Wait up to 8s for React SPA to mount job cards in the DOM
    async function waitForJobCards(maxWaitMs = 8000) {
      const start = Date.now();
      while (Date.now() - start < maxWaitMs) {
        if (isHalted) return [];

        const found = getJobCardsOnPage();
        if (found.length > 0) return found;

        const bodyText = (document.body?.innerText || '').toLowerCase();
        if (bodyText.includes('no jobs found') || bodyText.includes('0 job vacancies') || bodyText.includes('no results found')) {
          return [];
        }

        await sleep(350);
      }

      return [];
    }

    let cards = await waitForJobCards(8000);

    // Synchronize in-page UI filters AFTER SPA hydration, then re-read cards if filter changed
    const filterChanged = await syncPageFilters(settings);
    if (filterChanged) {
      cards = await waitForJobCards(8000);
    }

    log(`🚀 Naukri Auto-Apply Crawler active on page! Target: up to ${maxJobs} jobs.`, 'info');
    log(`Found ${cards.length} job cards on current search page.`, 'info');

    if (cards.length === 0) {
      log('ℹ️ No job cards found on this page. Concluding query without jumping pages.', 'info');
      chrome.runtime.sendMessage({ action: 'QUERY_RESULTS_FINISHED', recommendedJobsUrl: findHeaderJobsUrl() }).catch(() => {});
      updateFloatingPill('Queue query completed.', true);
      isRunning = false;
      return;
    }

    let pageScannedCount = 0;

    for (let i = 0; i < cards.length; i++) {
      if (isHalted) break;

      // Check overall session cap
      const curData = await chrome.storage.local.get(['autoApplySession']);
      const totalApplied = curData.autoApplySession?.stats?.applied || 0;
      const liveMaxJobs = curData.autoApplySession?.settings?.maxJobsPerSession || maxJobs;
      if (totalApplied >= liveMaxJobs) {
        log(`🎯 Target reached: Applied to ${totalApplied} jobs! Completing session.`, 'success');
        playAudioChime();
        chrome.runtime.sendMessage({ action: 'SESSION_COMPLETED' }).catch(() => {});
        updateFloatingPill(`Done! Applied to ${totalApplied} jobs.`, true);
        isRunning = false;
        return;
      }

      const card = cards[i];
      try {
        const liveSettings = curData.autoApplySession?.settings || settings;
        const result = await processJobTuple(card, profile, liveSettings, activeQuery);
        if (result !== 'already_processed') {
          pageScannedCount++;
          await humanDelay(liveSettings.stepDelayMs || 1200);
        }
      } catch (cardErr) {
        console.error('[Applier] Error processing job card tuple:', cardErr);
        log(`⚠️ Skipping card due to DOM parsing error. Continuing...`, 'warning');
      }
    }

    if (isHalted) {
      isRunning = false;
      return;
    }

    // Pagination: scroll down to trigger lazy rendering and find the Next Page button
    log('Finished evaluating cards on current page. Checking for Next Page...', 'info');
    try {
      window.scrollTo({ top: document.body.scrollHeight - 400, behavior: 'smooth' });
    } catch (_) {}
    await sleep(2000);

    function isValidNextButton(el) {
      if (!el) return false;
      if (el.hasAttribute('disabled')) return false;
      if (el.getAttribute('aria-disabled') === 'true') return false;
      if (el.classList.contains('disabled')) return false;

      // Never pick links/buttons inside job cards, company badges, headers, nav, or filters
      if (el.closest?.(
        '.srp-jobtuple-wrapper, article.jobTuple, div.cust-job-tuple, div[data-job-id], ' +
        'header, nav, aside, [class*="filter" i], [class*="comp-dtls" i]'
      )) {
        return false;
      }
      if (el.classList?.contains('comp-name') || el.classList?.contains('title')) {
        return false;
      }

      const txt = (el.textContent || '').replace(/\s+/g, ' ').toLowerCase().trim();
      const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').toLowerCase().trim();
      const title = (el.getAttribute('title') || '').replace(/\s+/g, ' ').toLowerCase().trim();
      const href = el.getAttribute('href') || el.href || '';
      const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';

      // Strictly reject Previous buttons
      if (txt.includes('previous') || aria.includes('previous') || title.includes('previous') || cls.includes('previous')) {
        return false;
      }

      // Require explicit pagination Next labels (never substring-match names like "Mahendra Nextwealth" or "Next.js Developer")
      const isNextLabel = (val) => /^next(?:\s*page)?(?:\s*[›»>])?$/.test(val) || /\bnext\s+page\b/.test(val);
      const isNext = isNextLabel(txt) || isNextLabel(aria) || isNextLabel(title) || cls.includes('pagination-next');
      if (!isNext) return false;

      // Reject invalid or undefined destinations
      if (href.includes('undefined')) return false;

      return true;
    }

    const paginationContainer = document.querySelector('#lastCompMark, .pagination, [class*="pagination" i], [class*="pages" i]');
    const scopedCandidates = paginationContainer
      ? Array.from(paginationContainer.querySelectorAll('a, button, .pagination-next'))
      : [];
    const fallbackCandidates = Array.from(document.querySelectorAll(
      '.pagination a, [class*="pagination" i] a, [class*="pages" i] a, a[class*="styles_btn-secondary"], a.styles_btn-secondary__2AsIP, .pagination-next, a[aria-label*="Next" i], button[aria-label*="Next" i]'
    ));
    const candidateLinks = scopedCandidates.length > 0 ? [...scopedCandidates, ...fallbackCandidates] : fallbackCandidates;
    let nextBtn = candidateLinks.find(isValidNextButton);

    // Wait briefly if Naukri's pagination shimmer is currently loading before falling back
    const shimmerCheckStart = Date.now();
    while (!nextBtn && Date.now() - shimmerCheckStart < 3000) {
      if (isHalted) { isRunning = false; return; }
      const shimmer = document.querySelector('[class*="pagination-shimmer" i], [class*="loadMore-shimmer" i]');
      if (!shimmer && document.querySelector('#lastCompMark, [class*="pagination" i]')) break;
      await sleep(300);
      const retryContainer = document.querySelector('#lastCompMark, .pagination, [class*="pagination" i], [class*="pages" i]');
      const retryScoped = retryContainer ? Array.from(retryContainer.querySelectorAll('a, button, .pagination-next')) : [];
      nextBtn = retryScoped.find(isValidNextButton) || candidateLinks.find(isValidNextButton);
    }

    // Fallback: Check numeric pagination for current page + 1
    if (!nextBtn) {
      const curPageMatch = window.location.pathname.match(/-(\d+)$/) || window.location.href.match(/page=(\d+)/);
      const curPage = curPageMatch ? parseInt(curPageMatch[1], 10) : 1;
      const targetPage = curPage + 1;
      const numLinks = Array.from(document.querySelectorAll('#lastCompMark a, .pagination a, [class*="pagination" i] a, [class*="pages" i] a'));
      nextBtn = numLinks.find(el => {
        if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled')) return false;
        const t = (el.textContent || '').trim();
        const h = el.getAttribute('href') || '';
        if (h.includes('undefined')) return false;
        return t === String(targetPage) || h.includes(`-${targetPage}?`) || h.endsWith(`-${targetPage}`) || h.includes(`page=${targetPage}`);
      });
    }

    if (nextBtn) {
      log('Navigating to Next Page...', 'info');
      const urlBefore = window.location.href;
      const firstCardIdBefore = extractJobId(cards[0]);
      const currentSearch = window.location.search || '';
      const rawHref = nextBtn.getAttribute('href') || nextBtn.href || '';

      // Trigger SPA click first so Naukri keeps active filter state & query params
      window.NaukriFormFiller?.triggerHumanClick(nextBtn);

      // Poll up to 8 seconds for ACTUAL first card DOM change (respecting Pause/Stop!)
      let cardsChanged = false;
      const navStart = Date.now();
      while (Date.now() - navStart < 8000) {
        if (isHalted) { isRunning = false; return; }
        await sleep(400);
        if (isHalted) { isRunning = false; return; }
        const curCards = getJobCardsOnPage();
        const firstCardNow = curCards.length > 0 ? extractJobId(curCards[0]) : null;
        if (firstCardNow && firstCardNow !== firstCardIdBefore) {
          cardsChanged = true;
          break;
        }
      }

      if (isHalted) {
        isRunning = false;
        return;
      }

      if (cardsChanged) {
        await sleep(800);
        if (isHalted) { isRunning = false; return; }
        isRunning = false;
        runCrawlSession();
      } else if (window.location.href !== urlBefore) {
        // URL updated via SPA but new cards were still slow/empty — wait slightly more or reload target URL with params
        let targetReloadUrl = window.location.href;
        if (currentSearch && !targetReloadUrl.includes('?')) {
          targetReloadUrl += currentSearch;
        }
        window.location.href = targetReloadUrl;
      } else if (rawHref && !rawHref.startsWith('javascript:') && !rawHref.startsWith('#')) {
        // Fallback URL navigation: preserve ?jobAge=...&experience=... query params
        let fullNextUrl = rawHref;
        if (!fullNextUrl.startsWith('http')) {
          fullNextUrl = `https://www.naukri.com${fullNextUrl.startsWith('/') ? '' : '/'}${fullNextUrl}`;
        }
        if (currentSearch && !fullNextUrl.includes('?')) {
          fullNextUrl += currentSearch;
        }
        window.location.href = fullNextUrl;
      } else {
        log('Next page transition did not update listings. Concluding query.', 'info');
        chrome.runtime.sendMessage({ action: 'QUERY_RESULTS_FINISHED', recommendedJobsUrl: findHeaderJobsUrl() }).catch(() => {});
        updateFloatingPill('Queue query completed.', true);
        isRunning = false;
      }
    } else {
      log('No more pages for current search query. Notifying queue worker...', 'info');
      chrome.runtime.sendMessage({ action: 'QUERY_RESULTS_FINISHED', recommendedJobsUrl: findHeaderJobsUrl() }).catch(() => {});
      updateFloatingPill('Queue query completed.', true);
      isRunning = false;
    }
  }

  // ===========================================================================
  // LISTENERS
  // ===========================================================================
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'HALT_ENGINE') {
      isHalted = true;
      isRunning = false;
      removeFloatingPill();
      sendResponse({ status: 'halted' });
      return true;
    }

    if (request.action === 'PAUSE_ENGINE') {
      isHalted = true;
      isRunning = false;
      showPausedFloatingPill();
      sendResponse({ status: 'paused' });
      return true;
    }

    if (request.action === 'SESSION_COMPLETED') {
      isHalted = true;
      isRunning = false;
      playAudioChime();
      updateFloatingPill('🎉 Auto-Apply Session Finished!', true);
      sendResponse({ status: 'done' });
      return true;
    }

    if (request.action === 'RESUME_AUTO_APPLY') {
      isHalted = false;
      window._naukriManualResume = true;
      const wasCaptcha = Boolean(window._naukriCaptchaPaused);
      if (wasCaptcha) {
        hideCaptchaPillNotice();
      }
      if (!isRunning && !window.location.pathname.includes('/job-listings') && !window.location.pathname.includes('/job-desc') && !window.location.pathname.includes('/myapply/saveApply')) {
        sendRuntimeMessage({ action: 'GET_TAB_CONTEXT' }).then((ctx) => {
          if (ctx?.isCrawlTab) {
            if (!wasCaptcha) hideCaptchaPillNotice();
            log('▶️ Resuming Auto-Apply crawler...', 'info');
            runCrawlSession();
          }
        });
      }
      sendResponse({ status: 'resumed' });
      return true;
    }

    if (request.action === 'PLAY_ALERT_CHIME') {
      playAudioChime();
      sendResponse({ status: 'chime_played' });
      return true;
    }

    if (request.action === 'EXECUTE_DETAIL_APPLY') {
      if (window.location.pathname.includes('/myapply/saveApply') || window.location.href.includes('/saveApply')) {
        handleSaveApplyPage();
      } else {
        initializeDetailPageHandler(true);
      }
      sendResponse({ status: 'started' });
      return true;
    }
  });

  function extractJobHighlightsText() {
    const chunks = [];
    const seen = new Set();
    const isExcluded = (el) => Boolean(el?.closest?.(
      'header, nav, footer, #naukri-auto-applier-pill, [class*="simjobs" i], [class*="might-be-interested" i], [class*="similar-jobs" i], [class*="chatbot" i]'
    ));
    const stripSections = (txt) => String(txt || '')
      .split(/\b(?:job\s+match\s+score|job\s+description|role\s*(?:&|and)\s*responsibilities)\b/i)[0]
      .replace(/^job\s+highlights\s*:?\s*/i, '')
      .trim();

    document.querySelectorAll('[class*="job-highlight" i], [class*="jobHighlight" i], [class*="job-highlights" i]').forEach(el => {
      if (isExcluded(el)) return;
      const t = stripSections(el.innerText || el.textContent || '');
      if (t && t.length <= 2500 && !seen.has(t)) {
        seen.add(t);
        chunks.push(t);
      }
    });

    const headings = document.querySelectorAll('h1, h2, h3, h4, div, p, span');
    for (const el of headings) {
      if (isExcluded(el)) continue;
      if ((el.children?.length || 0) > 1) continue;
      if (!/^job\s+highlights$/i.test((el.textContent || '').trim())) continue;
      const box = el.parentElement || el;
      let t = stripSections(box.innerText || box.textContent || '');
      if (!t && el.nextElementSibling && !isExcluded(el.nextElementSibling)) {
        t = stripSections(el.nextElementSibling.innerText || el.nextElementSibling.textContent || '');
      }
      if (t && t.length <= 2500 && !seen.has(t)) {
        seen.add(t);
        chunks.push(t);
      }
    }
    return chunks.join('\n').trim();
  }

  // Autonomous Detail Page Apply Runner (clicks blue #apply-button, fills drawer, submits, notifies background)
  let detailFlowStarted = false;
  let detailApplyTriggered = false;

  async function handleAutoApplyOnDetailPage(isManual = false) {
    if (detailApplyTriggered && !isManual) return;
    detailApplyTriggered = true;
    isRunning = true;

    function setBtnUi(text, bg = '#10b981', disabled = true) {
      let status = 'running';
      let isDone = !disabled;
      if (bg.includes('ef4444') || bg.includes('f59e0b')) {
        status = 'warning';
      } else if (bg.includes('3b82f6') || bg.includes('64748b')) {
        status = 'info';
      } else if (bg.includes('059669')) {
        status = 'success';
        isDone = true;
      }
      updateFloatingPill(text, { isDone, status, showStop: !isDone });
    }

    setBtnUi('⚡ Finding Apply button...', '#10b981', true);
    log('⚡ Auto-Apply running on Job Details page...', 'info');

    await sleep(800);

    const data = await chrome.storage.local.get(['userProfile', 'autoApplySession']);
    const profile = data.userProfile || {};
    const settings = data.autoApplySession?.settings || profile.autoApplierSettings || {};

    const title = (document.querySelector('h1')?.textContent || document.title || 'Job').trim();
    const compEl = document.querySelector(
      '[class*="jd-header-comp-name"] a, [class*="hiring-for"], a.comp-name, .comp-name, [class*="company-name"], [class*="companyName"]'
    );
    let company = (compEl?.textContent || '').trim();
    if (!company || company.toLowerCase() === 'company') {
      const headerComp = document.querySelector('#job_header a[title], .styles_job-header-container___0wLZ a[title]');
      if (headerComp) company = (headerComp.getAttribute('title') || headerComp.textContent || '').trim();
    }
    if (!company) company = 'Company';
    const jobUrl = window.location.href.split('#')[0];
    const urlIdMatch = jobUrl.match(/-(\d{7,15})(?:\?|$)/);
    const jobId = urlIdMatch ? urlIdMatch[1] : null;

    const headerContainer = document.querySelector('.styles_job-header-container___0wLZ, [class*="job-header"], [class*="jd-header"]');
    const headerText = headerContainer ? headerContainer.innerText : '';
    const salEl = document.querySelector('.styles_jhc__salary__jdfEC, [class*="salary-container"], [class*="salary"]');
    let salaryText = (salEl?.textContent || '').trim();
    if (!salaryText) {
      const salMatch = headerText.match(/(\d+.*(?:Lacs|LPA|PA|P\.A\.|Per Annum))/i);
      if (salMatch) salaryText = salMatch[1];
    }
    const headerLocEl = headerContainer?.querySelector('.styles_jhc__loc___Du2H, .styles_jhc__location__W_pVs, [class*="jhc__loc" i], [class*="location-container" i], [class*="location" i]');
    const locEl = headerLocEl || document.querySelector('.styles_jhc__loc___Du2H, .styles_jhc__location__W_pVs, [class*="jhc__loc" i], [class*="location-container" i]');
    let location = (locEl?.textContent || '').trim();
    if (!location) {
      const locAnchor = headerContainer?.querySelector('a[href*="jobs-in-"]');
      if (locAnchor) location = locAnchor.textContent.trim();
    }
    const headerExpEl = headerContainer?.querySelector('.styles_jhc__exp__k_giM, [class*="jhc__exp" i], [class*="exp-container" i], [class*="experience" i]');
    const expEl = headerExpEl || document.querySelector('.styles_jhc__exp__k_giM, [class*="jhc__exp" i], [class*="exp-container" i]');
    let expText = (expEl?.textContent || '').trim();
    if (!expText || (!/\d/.test(expText) && !/\b(fresher|entry)\b/i.test(expText))) {
      const expMatch = headerText.match(/(\d+\s*-\s*\d+\s*(?:years|yrs)|\d+\+?\s*(?:years|yrs)|fresher)/i);
      if (expMatch) expText = expMatch[1];
    }
    const postedEl = document.querySelector('.styles_jhc__jd-stats__KrId0, .styles_jhc__stat__vY6jL, [class*="jd-stats" i], [class*="jhc__stat" i], [class*="posted" i]');
    const postedText = (postedEl?.innerText || postedEl?.textContent || headerText).trim();

    const jdContainerForContact = document.querySelector('.styles_JDC__dang-inner-html__h0K4t, [class*="job-desc" i], section[class*="description" i], [class*="jd-description" i]');
    const initialHighlightsText = extractJobHighlightsText();
    const contactScanText = `${title}\n${company}\n${headerText}\n${initialHighlightsText}\n${jdContainerForContact?.innerText || jdContainerForContact?.textContent || ''}`;
    const contactInfo = window.NaukriMatcher?.extractRecruiterContact(contactScanText) || { hasContact: false };
    if (contactInfo.hasContact) {
      log(`📞 Direct Recruiter Contact Detected on Details: ${contactInfo.summary}`, 'success');
    }

    async function finishDetail(status, reason = '', keepTabOpen = false) {
      isRunning = false;
      if (!isManual) {
        chrome.runtime.sendMessage({
          action: 'DETAIL_APPLY_FINISHED',
          status,
          reason,
          keepTabOpen: Boolean(keepTabOpen),
          job: { title, company, url: jobUrl, contactInfo }
        }).catch(() => {});
      }
    }

    try {
    // Wait up to 3.5s for full JD body or Job highlights box to hydrate before re-checking blacklist/company/experience rules
    if (!isManual && window.NaukriMatcher) {
      const jdWaitStart = Date.now();
      while (Date.now() - jdWaitStart < 3500) {
        if (isHalted) return finishDetail('skipped', 'halted', false);
        const jdNode = document.querySelector('.styles_JDC__dang-inner-html__h0K4t, [class*="job-desc" i], section[class*="description" i], [class*="jd-description" i]');
        if ((jdNode && (jdNode.textContent || '').trim().length > 40) || extractJobHighlightsText().length > 20) break;
        await sleep(250);
      }

      const fullDescEl = document.querySelector('.styles_JDC__dang-inner-html__h0K4t, [class*="job-desc" i], section[class*="description" i], [class*="jd-description" i]');
      const fullJdText = (fullDescEl?.innerText || fullDescEl?.textContent || '').trim();
      const highlightsText = extractJobHighlightsText();
      const detailCheckText = `${title}\n${company}\n${location}\n${expText}\n${salaryText}\n${postedText}\n${highlightsText}\n${fullJdText}`;

      const detailCompanyCandidates = [
        company,
        ...Array.from(document.querySelectorAll('[class*="jd-header-comp-name" i], [class*="hiring-for" i], [class*="posted" i], a.comp-name, .comp-name, [class*="company-name" i], [class*="companyName" i]'))
          .map(el => (el.getAttribute?.('title') || el.textContent || '').trim())
      ].filter(Boolean);
      const detailPostedBy = `${headerText}\n${postedText}`.match(/(?:posted\s+by|hiring\s+by|recruiter\s*[:\-])\s+([^\n|•]{2,60})/i);
      if (detailPostedBy?.[1]) detailCompanyCandidates.push(detailPostedBy[1].trim());

      if (settings.blockAiSpam !== false) {
        const spamRes = window.NaukriMatcher.isAiGigSpam(title, company, `${highlightsText}\n${fullJdText}`.trim());
        if (spamRes.isSpam) {
          log(`⏭️ Skipped on details page (AI/Gig Spam: ${spamRes.reason}): "${title}"`, 'warning');
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'ai_spam' } });
          return finishDetail('skipped', 'ai_spam', false);
        }
      }

      const sessionObj = data.autoApplySession;
      const activeDetailQuery = sessionObj?.phase === 'recommended_jobs'
        ? settings.targetJobQuery
        : (sessionObj?.queryQueue?.[sessionObj?.currentQueryIndex] || settings.targetJobQuery);
      if (settings.matchTitleRelevance !== false && activeDetailQuery) {
        const isTitleOk = window.NaukriMatcher.checkTitleRelevance(title, activeDetailQuery);
        if (!isTitleOk) {
          log(`⏭️ Skipped on details page (Title Irrelevant): "${title}" for "${activeDetailQuery}"`, 'warning');
          setBtnUi('⏭️ Skipped (Title Irrelevant)', '#64748b', false);
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'title_relevance' } });
          return finishDetail('skipped', 'title_relevance', false);
        }
      }

      if (settings.blockedCompanies) {
        const blockedDetailCo = detailCompanyCandidates.find(c => window.NaukriMatcher.isCompanyBlocked(c, settings.blockedCompanies));
        if (blockedDetailCo) {
          log(`⏭️ Skipped on details page (Blocked Company/Consultancy): "${blockedDetailCo}"`, 'warning');
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'company' } });
          return finishDetail('skipped', 'company', false);
        }
      }

      if (settings.strictLocation && settings.targetLocation && location) {
        if (!window.NaukriMatcher.checkLocationMatch(location, settings.targetLocation)) {
          log(`⏭️ Skipped on details page (Outside Target City: "${location}")`, 'warning');
          setBtnUi('⏭️ Skipped (Location)', '#64748b', false);
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'location' } });
          return finishDetail('skipped', 'location', false);
        }
      }

      if (settings.blacklistKeywords) {
        const detailBadKw = window.NaukriMatcher.findBlacklistedKeyword
          ? window.NaukriMatcher.findBlacklistedKeyword(detailCheckText, settings.blacklistKeywords)
          : (window.NaukriMatcher.isBlacklisted(detailCheckText, settings.blacklistKeywords) ? 'blacklist' : null);
        if (detailBadKw) {
          log(`⏭️ Skipped on details page (Negative Keyword "${detailBadKw}"): "${title}" at "${company}"`, 'warning');
          setBtnUi(`⏭️ Skipped (${detailBadKw})`, '#64748b', false);
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'blacklist' } });
          return finishDetail('skipped', 'blacklist', false);
        }
      }

      const parsedDetailExp = window.NaukriMatcher.parseExperienceRequirement(title, fullJdText, expText, highlightsText);
      if (parsedDetailExp !== null && settings.userYearsExp !== undefined && parsedDetailExp > Number(settings.userYearsExp)) {
        log(`⏭️ Skipped on details page (Requires ${parsedDetailExp}+ Yrs Exp): "${title}"`, 'warning');
        setBtnUi(`⏭️ Skipped (${parsedDetailExp}+ Yrs)`, '#64748b', false);
        await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'experience' } });
        return finishDetail('skipped', 'experience', false);
      }

      if (settings.minMonthlySalary && salaryText) {
        const salParsed = window.NaukriMatcher.parseMonthlySalary(salaryText);
        if (salParsed && salParsed.maxMonthly && salParsed.maxMonthly < Number(settings.minMonthlySalary)) {
          log(`⏭️ Skipped on details page (Salary below ₹${settings.minMonthlySalary}/mo): "${salaryText}"`, 'warning');
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'salary' } });
          return finishDetail('skipped', 'salary', false);
        }
      }

      if (settings.jobFreshness && settings.jobFreshness !== 'all' && window.NaukriMatcher.parseJobAgeDays) {
        const postAgeDays = window.NaukriMatcher.parseJobAgeDays(postedText || headerText);
        const maxAgeDays = Number(settings.jobFreshness);
        if (postAgeDays !== null && !isNaN(maxAgeDays) && postAgeDays > maxAgeDays) {
          log(`⏭️ Skipped on details page (Stale Post: ~${postAgeDays}d old)`, 'warning');
          await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'freshness' } });
          return finishDetail('skipped', 'freshness', false);
        }
      }
    }

    // 1. Poll for the Apply button OR #already-applied badge on the details page (up to 8 seconds)
    async function waitForDetailApplyState(maxWaitMs = 8000) {
      const start = Date.now();
      while (Date.now() - start < maxWaitMs) {
        if (isHalted) return { state: 'halted' };

        const alreadyEl = document.getElementById('already-applied') ||
                          document.querySelector('.already-applied, [id*="already-applied"]');
        if (alreadyEl) {
          return { state: 'already_applied', element: alreadyEl };
        }

        const candidates = Array.from(document.querySelectorAll(
          '#apply-button, button.apply-button, button[class*="apply-button"], [id*="apply-button"], a.apply-button, a[class*="apply-button"], .styles_jhc__apply-button-container__5Bqnb button, [class*="apply-button-container"] button, #job_header button, button, a[role="button"]'
        ));

        let btn = candidates.find(el => {
          if (el.id === 'naukri-btn-instant-apply' || el.closest('#naukri-auto-applier-pill') || el.closest('#naukri-standalone-auto-apply-btn')) return false;
          if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
          const txt = (el.textContent || el.value || '').trim().toLowerCase();
          return el.id === 'apply-button' ||
                 el.classList.contains('apply-button') ||
                 txt === 'apply' || txt === 'apply now' || txt === 'quick apply' || txt === 'apply on naukri' ||
                 txt === 'applied' || txt === 'already applied' ||
                 txt.includes('company site') || txt.includes('employer website');
        });
        if (btn) return { state: 'button', element: btn };

        const anyApply = document.getElementById('apply-button') || document.querySelector('button.apply-button, button[class*="apply-button"]');
        if (anyApply) {
          try { anyApply.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
          return { state: 'button', element: anyApply };
        }

        await sleep(250);
      }
      return { state: 'missing' };
    }

    const applyState = await waitForDetailApplyState(10000);
    if (applyState.state === 'halted') return finishDetail('skipped', 'halted');

    if (applyState.state === 'already_applied') {
      log(`ℹ️ Already applied to "${title}" at "${company}".`, 'info');
      setBtnUi('ℹ️ Already Applied!', '#3b82f6', false);
      await sendRuntimeMessage({
        action: 'UPDATE_STATS',
        delta: { skipped: 1, reason: 'already_applied' }
      });
      return finishDetail('skipped', 'already_applied');
    }

    const applyBtn = applyState.element;

    if (!applyBtn) {
      // Check if an interactive form / questionnaire drawer is already open on the page before assuming missing
      const openDrawer = window.NaukriFormFiller?.getActiveContainer?.();
      if (openDrawer && openDrawer !== document.body && !isHalted) {
        const inlineRes = await executeApplicationWizard(profile, settings, isManual);
        if (inlineRes.success) {
          log(`🎉 Application submitted successfully for "${title}" at "${company}"!`, 'success');
          playAudioChime();
          setBtnUi('🎉 Applied Successfully!', '#059669', false);
          await sendRuntimeMessage({
            action: 'JOB_APPLIED',
            job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, appliedVia: 'Screening Wizard', contactInfo }
          });
          await sleep(1000);
          return finishDetail('applied');
        }
        const shouldOpenInlineTab = settings.openManualTab !== false;
        await sendRuntimeMessage({
          action: 'SAVE_JOB',
          job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: 'Incomplete: Manual Details Required', contactInfo }
        });
        if (shouldOpenInlineTab || isManual) {
          startManualApplyWatcher({ id: jobId, title, company, location, salary: salaryText, url: jobUrl, contactInfo });
        }
        return finishDetail('saved', 'unresolved_fields', shouldOpenInlineTab);
      }

      // Check if already applied text exists on page
      const bodyText = (document.body?.innerText || '').toLowerCase();
      if (bodyText.includes('already applied') || bodyText.includes('you have already applied')) {
        log(`ℹ️ Already applied to "${title}" at "${company}".`, 'info');
        setBtnUi('ℹ️ Already Applied!', '#3b82f6', false);
        await sendRuntimeMessage({
          action: 'UPDATE_STATS',
          delta: { skipped: 1, reason: 'already_applied' }
        });
        return finishDetail('skipped', 'already_applied');
      }

      // Check if genuinely logged out (only when NO apply button exists and a login action is shown)
      const hasLoginPrompt = Boolean(document.querySelector(
        '#continue-with-google-button, .continue-with-google-button, [class*="apply-button-container"] a[href*="login"], [class*="apply-button-container"] button[class*="login"]'
      ));
      if (hasLoginPrompt) {
        log('⚠️ Naukri login required to apply.', 'warning');
        setBtnUi('⚠️ Please Login to Naukri to Apply', '#f59e0b', false);
        updateFloatingPill('⚠️ Please Login to Naukri to Apply', { isDone: true, status: 'warning', showStop: false });
        await sendRuntimeMessage({
          action: 'SAVE_JOB',
          job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: 'Naukri Login Required', contactInfo }
        });
        const shouldOpenLoginTab = settings.openManualTab !== false;
        return finishDetail('saved', 'login_required', shouldOpenLoginTab);
      }

      log(`⚠️ Apply button not found on "${title}". Saving to Saved Jobs.`, 'warning');
      setBtnUi('⚠️ Apply Button Not Found', '#ef4444', false);
      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: 'Apply Button Not Found on Details', contactInfo }
      });
      return finishDetail('saved', 'apply_button_not_found');
    }

    const btnText = (applyBtn.textContent || applyBtn.value || '').toLowerCase().trim();

    // 2. Check if already applied button
    if (btnText === 'applied' || btnText.includes('already applied') || (applyBtn.disabled && btnText.includes('applied'))) {
      log(`ℹ️ Already applied to "${title}" at "${company}".`, 'info');
      setBtnUi('ℹ️ Already Applied!', '#3b82f6', false);
      await sendRuntimeMessage({
        action: 'UPDATE_STATS',
        delta: { skipped: 1, reason: 'already_applied' }
      });
      return finishDetail('skipped', 'already_applied');
    }

    // 3. Check if external Company Site button
    if (btnText.includes('company site') || btnText.includes('employer website') || btnText.includes('apply on company')) {
      log(`📋 External Company Site listing -> Saving to Saved Jobs.`, 'info');
      setBtnUi('📋 External Company Site (Saved)', '#64748b', false);
      const companyUrl = applyBtn.href || (applyBtn.closest('a') ? applyBtn.closest('a').href : jobUrl);
      const reasonText = contactInfo.hasContact
        ? `External Site + 📞 Direct Contact: ${contactInfo.summary}`
        : 'External Company Site';
      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: jobId, title, company, location, salary: salaryText, url: companyUrl, reason: reasonText, contactInfo }
      });
      return finishDetail('saved', 'company_site');
    }

    // 4. Click the Apply button!
    log(`⚡ Clicking Apply button for "${title}" at "${company}"...`, 'info');
    setBtnUi('⚡ Opening application...', '#10b981', true);
    window.NaukriFormFiller?.triggerHumanClick(applyBtn);

    // Poll up to 5.5s for 1-click confirmation (#already-applied / toast), login modal, or chatbot/drawer mount
    await sleep(900);
    const postClickStart = Date.now();
    while (Date.now() - postClickStart < 4600) {
      const lm = document.querySelector('#login-modal, div[class*="auth-modal"], div[class*="login-container"]');
      if (lm && (lm.offsetWidth > 0 || window.getComputedStyle(lm).display !== 'none')) break;
      if (window.NaukriFormFiller?.isApplicationSubmitted()) break;

      const activeDrawer = window.NaukriFormFiller?.getActiveContainer();
      if (activeDrawer && activeDrawer !== document.body &&
          !activeDrawer.classList?.contains('chatbot_Hidden') &&
          !activeDrawer.classList?.contains('chatbot_leftHide')) {
        await sleep(500); // Allow chatbot content/options inside drawer to mount
        break;
      }

      const btnStillThere = Boolean(document.getElementById('apply-button'));
      if (isHalted && !isManual && Date.now() - postClickStart >= 1600) break;
      if (btnStillThere && Date.now() - postClickStart >= 3000) break;
      await sleep(300);
    }

    // Check if clicking Apply prompted an unexpected login modal (e.g. session expired)
    const loginModal = document.querySelector('#login-modal, div[class*="auth-modal"], div[class*="login-container"]');
    if (loginModal && (loginModal.offsetWidth > 0 || window.getComputedStyle(loginModal).display !== 'none')) {
      log('⚠️ Naukri login session expired or required.', 'warning');
      setBtnUi('⚠️ Please Login to Naukri to Apply', '#f59e0b', false);
      updateFloatingPill('⚠️ Please Login to Naukri to Apply', { isDone: true, status: 'warning', showStop: false });
      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: 'Naukri Login Required', contactInfo }
      });
      const shouldOpenLoginTab = settings.openManualTab !== false;
      return finishDetail('saved', 'login_required', shouldOpenLoginTab);
    }

    // 5. Check if 1-click apply succeeded immediately without opening drawer
    if (window.NaukriFormFiller?.isApplicationSubmitted()) {
      log(`🎉 Applied successfully to "${title}" at "${company}"!`, 'success');
      playAudioChime();
      setBtnUi('🎉 Applied Successfully!', '#059669', false);
      updateFloatingPill('🎉 Applied Successfully!', { isDone: true, status: 'success', showStop: false });
      await sendRuntimeMessage({
        action: 'JOB_APPLIED',
        job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, appliedVia: '1-Click Apply', contactInfo }
      });
      await sleep(1000);
      return finishDetail('applied');
    }

    // 7. Run Application Wizard for drawer / chatbot screening questions
    setBtnUi('📝 Auto-filling screening questions...', '#10b981', true);
    const wizardResult = await executeApplicationWizard(profile, settings, isManual);

    if (wizardResult.success) {
      log(`🎉 Application wizard submitted successfully for "${title}" at "${company}"!`, 'success');
      playAudioChime();
      setBtnUi('🎉 Applied Successfully!', '#059669', false);
      updateFloatingPill('🎉 Applied Successfully!', { isDone: true, status: 'success', showStop: false });
      await sendRuntimeMessage({
        action: 'JOB_APPLIED',
        job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, appliedVia: 'Screening Wizard', contactInfo }
      });
      await sleep(1000);
      return finishDetail('applied');
    } else if (wizardResult.reason === 'blacklist_question') {
      log(`⏭️ Skipped via chatbot screening (Negative Keyword "${wizardResult.matchedKeyword}"): "${title}"`, 'warning');
      setBtnUi(`⏭️ Skipped (${wizardResult.matchedKeyword})`, '#64748b', false);
      await sendRuntimeMessage({ action: 'UPDATE_STATS', delta: { skipped: 1, reason: 'blacklist' } });
      return finishDetail('skipped', 'blacklist', false);
    } else {
      const failReason = wizardResult.reason === 'unresolved_fields' ? 'Unresolved Screening Questions' :
                         wizardResult.reason === 'max_steps_exceeded' ? 'Multi-Step Limit' :
                         (wizardResult.reason || 'Manual Review Required');

      const shouldOpenManualTab = settings.openManualTab !== false;
      log(
        shouldOpenManualTab && !isManual
          ? `🗂️ Needs your details: ${failReason}. Kept open in new tab while scanner continues...`
          : `✍️ Needs your details: ${failReason}. Please answer the questions and click Apply.`,
        'warning'
      );
      playAudioChime();
      setBtnUi('✍️ Please answer questions & click Apply', '#f59e0b', false);
      updateFloatingPill('✍️ Please answer questions & click Apply', { isDone: true, status: 'warning', showStop: false });

      const saveReason = contactInfo.hasContact
        ? `Incomplete: ${failReason} + 📞 Direct Contact: ${contactInfo.summary}`
        : `Incomplete: ${failReason}`;

      // Final safety check before marking as Saved: never downgrade an already-confirmed application
      let postWizardConfirmed = Boolean(window.NaukriFormFiller?.isApplicationSubmitted());
      if (!postWizardConfirmed) {
        const recheckStart = Date.now();
        while (Date.now() - recheckStart < 2000) {
          await sleep(350);
          if (window.NaukriFormFiller?.isApplicationSubmitted()) {
            postWizardConfirmed = true;
            break;
          }
        }
      }
      if (postWizardConfirmed) {
        log(`🎉 Applied successfully to "${title}" at "${company}"!`, 'success');
        playAudioChime();
        setBtnUi('🎉 Applied!', '#059669', false);
        const confirmedLoc = document.querySelector('[class*="jhc__location" i], [class*="jhc__loc" i], [class*="location-container" i]')?.textContent?.trim() || '';
        const confirmedSal = document.querySelector('[class*="jhc__salary"], [class*="salary"]')?.textContent?.trim() || '';
        await sendRuntimeMessage({
          action: 'JOB_APPLIED',
          job: {
            id: jobId,
            title,
            company,
            location: confirmedLoc,
            salary: confirmedSal,
            url: jobUrl,
            appliedVia: 'Auto-Apply (Confirmed)',
            contactInfo
          }
        });
        return finishDetail('applied', null, false);
      }

      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: jobId, title, company, location, salary: salaryText, url: jobUrl, reason: saveReason, contactInfo }
      });

      if (shouldOpenManualTab || isManual) {
        startManualApplyWatcher({
          id: jobId,
          title,
          company,
          location,
          salary: salaryText,
          url: jobUrl,
          contactInfo
        });
      }
      return finishDetail('saved', failReason, shouldOpenManualTab /* keepTabOpen */);
    }
    } catch (detailErr) {
      console.error('[Applier] Detail page error:', detailErr);
      log(`⚠️ Detail page error on "${title}": ${detailErr?.message || detailErr}`, 'warning');
      return finishDetail('saved', 'detail_error', false);
    }
  }

  // Watch a kept-open manual-details tab for inline submission (#already-applied / confirmation toast)
  function startManualApplyWatcher(meta) {
    if (window._naukriManualWatcherActive) return;
    window._naukriManualWatcherActive = true;
    let completed = false;
    let observer = null;
    let intervalId = null;
    let maxWatchTimer = null;

    const cleanup = () => {
      if (observer) {
        try { observer.disconnect(); } catch (_) {}
        observer = null;
      }
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (maxWatchTimer) {
        clearTimeout(maxWatchTimer);
        maxWatchTimer = null;
      }
    };

    const checkManualCompletion = async () => {
      if (completed) return;
      if (!window.NaukriFormFiller?.isApplicationSubmitted()) return;
      completed = true;
      cleanup();
      log(`🎉 Manual application confirmed for "${meta.title}" at "${meta.company}"!`, 'success');
      playAudioChime();
      updateFloatingPill('🎉 Applied Successfully!', { isDone: true, status: 'success', showStop: false });
      await sendRuntimeMessage({
        action: 'JOB_APPLIED',
        job: { ...meta, appliedVia: 'Manual Assist' }
      });
    };

    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver(() => { checkManualCompletion(); });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    }
    intervalId = setInterval(checkManualCompletion, 1500);
    maxWatchTimer = setTimeout(cleanup, 30 * 60 * 1000);
  }

  // Standalone Job Details Page: Floating UI Widget (Unified with bottom-left status pill)
  function renderDetailFloatingWidget({
    state, // 'auto_applying', 'already_applied', 'company_site', 'mismatch'
    reason = '',
    onClickApply = null
  }) {
    // Ensure any legacy buttons are removed
    const oldBtn = document.getElementById('naukri-standalone-auto-apply-btn');
    if (oldBtn) oldBtn.remove();

    if (state === 'auto_applying') {
      updateFloatingPill('⚡ Filter Matched! Auto-Applying...', {
        isDone: false,
        status: 'running',
        showStop: true
      });
    } else if (state === 'already_applied') {
      updateFloatingPill('ℹ️ Already Applied', {
        isDone: true,
        status: 'info',
        showStop: false
      });
    } else if (state === 'company_site') {
      updateFloatingPill('📋 External Company Site (Auto-Saved)', {
        isDone: true,
        status: 'info',
        showStop: false
      });
    } else if (state === 'mismatch') {
      updateFloatingPill(`⏭️ ${reason || 'Filtered Out'}`, {
        isDone: true,
        status: 'mismatch',
        showStop: false,
        actionButton: onClickApply ? {
          text: 'Apply Anyway',
          bg: '#059669',
          onClick: onClickApply
        } : null
      });
    }
  }

  // Standalone Job Details Page: Evaluate Filters & Autonomously Apply (Single idempotent entry point)
  async function initializeDetailPageHandler(fromBackgroundSignal = false) {
    if (detailFlowStarted) return;
    detailFlowStarted = true;

    let attempts = 0;
    while (attempts < 15) {
      if (document.querySelector('h1') || document.querySelector('.styles_job-header-container___0wLZ, [class*="jd-header"]')) {
        break;
      }
      await sleep(200);
      attempts++;
    }

    const data = await chrome.storage.local.get(['userProfile', 'autoApplySession', 'appliedJobs']);
    const profile = data.userProfile || {};
    const settings = data.autoApplySession?.settings || profile.autoApplierSettings || {};
    const appliedJobs = data.appliedJobs || [];

    const hasAutoApplyHash = window.location.hash.includes('autoApply=true');
    const isManagedChildTab = hasAutoApplyHash || Boolean(fromBackgroundSignal);

    // If this tab was opened by the background search crawler, skip standalone filter re-check & go straight to apply
    if (isManagedChildTab) {
      renderDetailFloatingWidget({ state: 'auto_applying' });
      await handleAutoApplyOnDetailPage(false);
      return;
    }

    // Extract Job Info for standalone manually-opened detail page
    const title = (document.querySelector('h1')?.textContent || document.title || 'Job').trim();
    const compEl = document.querySelector(
      '[class*="jd-header-comp-name"] a, [class*="hiring-for"], a.comp-name, .comp-name, [class*="company-name"], [class*="companyName"]'
    );
    let company = (compEl?.textContent || '').trim();
    if (!company || company.toLowerCase() === 'company') {
      const headerComp = document.querySelector('#job_header a[title], .styles_job-header-container___0wLZ a[title]');
      if (headerComp) company = (headerComp.getAttribute('title') || headerComp.textContent || '').trim();
    }
    if (!company) company = 'Company';

    const headerContainer = document.querySelector('.styles_job-header-container___0wLZ, [class*="job-header"], [class*="jd-header"]');
    const headerText = headerContainer ? headerContainer.innerText : '';

    // Wait up to 3.5s for full JD container or Job highlights box to hydrate on standalone pages too
    const standaloneJdWaitStart = Date.now();
    while (Date.now() - standaloneJdWaitStart < 3500) {
      const jdNode = document.querySelector('.styles_JDC__dang-inner-html__h0K4t, [class*="job-desc" i], section[class*="description" i], [class*="jd-description" i]');
      if ((jdNode && (jdNode.textContent || '').trim().length > 40) || extractJobHighlightsText().length > 20) break;
      await sleep(250);
    }

    const headerExpEl = headerContainer?.querySelector('.styles_jhc__exp__k_giM, [class*="jhc__exp" i], [class*="exp-container" i], [class*="experience" i]');
    const expEl = headerExpEl || document.querySelector('.styles_jhc__exp__k_giM, [class*="jhc__exp" i], [class*="exp-container" i]');
    let expText = (expEl?.textContent || '').trim();
    if (!expText || (!/\d/.test(expText) && !/\b(fresher|entry)\b/i.test(expText))) {
      const expMatch = headerText.match(/(\d+\s*-\s*\d+\s*(?:years|yrs)|\d+\+?\s*(?:years|yrs)|fresher)/i);
      if (expMatch) expText = expMatch[1];
    }

    const salEl = document.querySelector('.styles_jhc__salary__jdfEC, [class*="jhc__salary" i], [class*="salary-container" i], [class*="salary" i]');
    let salaryText = (salEl?.textContent || '').trim();
    if (!salaryText) {
      const salMatch = headerText.match(/(\d+.*(?:Lacs|LPA|PA|P\.A\.|Per Annum))/i);
      if (salMatch) salaryText = salMatch[1];
    }

    const headerLocEl = headerContainer?.querySelector('.styles_jhc__loc___Du2H, .styles_jhc__location__W_pVs, [class*="jhc__loc" i], [class*="location-container" i], [class*="location" i]');
    const locEl = headerLocEl || document.querySelector('.styles_jhc__loc___Du2H, .styles_jhc__location__W_pVs, [class*="jhc__loc" i], [class*="location-container" i]');
    let location = (locEl?.textContent || '').trim();
    if (!location) {
      const locAnchor = headerContainer?.querySelector('a[href*="jobs-in-"]');
      if (locAnchor) location = locAnchor.textContent.trim();
    }

    const postedEl = document.querySelector('.styles_jhc__jd-stats__KrId0, .styles_jhc__stat__vY6jL, [class*="jd-stats" i], [class*="jhc__stat" i], [class*="posted" i]');
    const postedText = (postedEl?.innerText || postedEl?.textContent || headerText).trim();

    const descEl = document.querySelector('.styles_JDC__dang-inner-html__h0K4t, [class*="job-desc" i], section[class*="description" i], [class*="jd-description" i]');
    const jobDesc = (descEl?.innerText || descEl?.textContent || '').trim();
    const highlightsText = extractJobHighlightsText();
    const fullSnippet = `${title}\n${company}\n${location}\n${expText}\n${salaryText}\n${postedText}\n${highlightsText}\n${jobDesc}`;
    const jobUrl = window.location.href.split('#')[0];
    const standaloneUrlKey = normUrlKey(jobUrl);
    const standaloneUrlIdMatch = jobUrl.match(/-(\d{7,15})(?:\?|$)/);
    const standaloneJobId = standaloneUrlIdMatch ? standaloneUrlIdMatch[1] : null;

    const standaloneCompanyCandidates = [
      company,
      ...Array.from(document.querySelectorAll('[class*="jd-header-comp-name" i], [class*="hiring-for" i], [class*="posted" i], a.comp-name, .comp-name, [class*="company-name" i], [class*="companyName" i]'))
        .map(el => (el.getAttribute?.('title') || el.textContent || '').trim())
    ].filter(Boolean);
    const standalonePostedBy = `${headerText}\n${postedText}`.match(/(?:posted\s+by|hiring\s+by|recruiter\s*[:\-])\s+([^\n|•]{2,60})/i);
    if (standalonePostedBy?.[1]) standaloneCompanyCandidates.push(standalonePostedBy[1].trim());

    // Recruiter Contact (scoped to header + highlights + JD body, not Similar Jobs / footer)
    const contactInfo = window.NaukriMatcher?.extractRecruiterContact(`${title}\n${company}\n${headerText}\n${highlightsText}\n${jobDesc}`) || { hasContact: false };

    // Check if already applied (by live badge or ID/URL only — never exact title+company across separate requisitions)
    const alreadyBadge = document.getElementById('already-applied') || document.querySelector('.already-applied, [id*="already-applied"]');
    const isAlreadyApplied = Boolean(alreadyBadge) ||
      appliedJobs.some(j =>
        (standaloneJobId && j.id && String(j.id) === String(standaloneJobId)) ||
        (standaloneUrlKey && normUrlKey(j.url) === standaloneUrlKey)
      ) ||
      (document.body?.innerText || '').toLowerCase().includes('already applied') ||
      (document.body?.innerText || '').toLowerCase().includes('you have already applied');

    if (isAlreadyApplied) {
      renderDetailFloatingWidget({ state: 'already_applied' });
      return;
    }

    // Evaluate Filter Rules via NaukriMatcher (ALWAYS checked for manually-opened standalone tabs)
    let mismatchReason = null;

    if (window.NaukriMatcher) {
      if (settings.blockAiSpam !== false) {
        const spam = window.NaukriMatcher.isAiGigSpam(title, company, `${highlightsText}\n${jobDesc}`.trim());
        if (spam.isSpam) mismatchReason = `AI/Gig Spam: ${spam.reason}`;
      }
      if (!mismatchReason && settings.blockedCompanies) {
        const blockedMatch = standaloneCompanyCandidates.find(c => window.NaukriMatcher.isCompanyBlocked(c, settings.blockedCompanies));
        if (blockedMatch) {
          mismatchReason = `Blocked Company/Consultancy: ${blockedMatch}`;
        }
      }
      if (!mismatchReason && settings.matchTitleRelevance !== false) {
        if (!window.NaukriMatcher.checkTitleRelevance(title, settings.targetJobQuery)) {
          mismatchReason = `Title Irrelevant: "${title}"`;
        }
      }
      if (!mismatchReason && settings.strictLocation) {
        if (!window.NaukriMatcher.checkLocationMatch(location, settings.targetLocation)) {
          mismatchReason = `Location Mismatch: ${location || 'Unknown'} (Target: ${settings.targetLocation})`;
        }
      }
      if (!mismatchReason && settings.blacklistKeywords) {
        if (window.NaukriMatcher.isBlacklisted(fullSnippet, settings.blacklistKeywords)) {
          mismatchReason = 'Blacklisted Keyword in Job Text';
        }
      }
      if (!mismatchReason) {
        const parsedExp = window.NaukriMatcher.parseExperienceRequirement(title, jobDesc, expText, highlightsText);
        if (parsedExp !== null && settings.userYearsExp !== undefined && parsedExp > Number(settings.userYearsExp)) {
          mismatchReason = `Requires ${parsedExp}+ Yrs Exp (Profile: ${settings.userYearsExp} Yrs)`;
        }
      }
      if (!mismatchReason && settings.minMonthlySalary) {
        const salParsed = window.NaukriMatcher.parseMonthlySalary(salaryText);
        if (salParsed && salParsed.maxMonthly && salParsed.maxMonthly < Number(settings.minMonthlySalary)) {
          mismatchReason = `Salary below ₹${settings.minMonthlySalary}/mo floor`;
        }
      }
      if (!mismatchReason && settings.jobFreshness && settings.jobFreshness !== 'all' && window.NaukriMatcher.parseJobAgeDays) {
        const postAgeDays = window.NaukriMatcher.parseJobAgeDays(postedText || fullSnippet);
        const maxAgeDays = Number(settings.jobFreshness);
        if (postAgeDays !== null && !isNaN(maxAgeDays) && postAgeDays > maxAgeDays) {
          mismatchReason = `Stale Post: ~${postAgeDays}d old (> ${maxAgeDays}d)`;
        }
      }
    }

    if (mismatchReason) {
      log(`⏭️ Standalone listing does not match filters: ${mismatchReason}`, 'info');
      renderDetailFloatingWidget({
        state: 'mismatch',
        reason: mismatchReason,
        onClickApply: () => {
          renderDetailFloatingWidget({ state: 'auto_applying' });
          handleAutoApplyOnDetailPage(true);
        }
      });
      return;
    }

    // Check if company site (only auto-save after passing filters)
    const applyBtnCandidate = document.getElementById('apply-button') || document.querySelector('button.apply-button, [class*="apply-button"]');
    const btnTxt = (applyBtnCandidate?.textContent || '').toLowerCase().trim();
    const isCompanySite = btnTxt.includes('company site') || btnTxt.includes('employer website') || btnTxt.includes('apply on company');

    if (isCompanySite) {
      renderDetailFloatingWidget({ state: 'company_site' });
      const companyUrl = applyBtnCandidate?.href || (applyBtnCandidate?.closest('a') ? applyBtnCandidate.closest('a').href : jobUrl);
      const standaloneIdMatch = jobUrl.match(/-(\d{7,15})(?:\?|$)/);
      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: { id: standaloneIdMatch ? standaloneIdMatch[1] : null, title, company, location, salary: salaryText, url: companyUrl, reason: 'External Company Site', contactInfo }
      });
      return;
    }

    // MATCHED! AUTONOMOUSLY APPLY WITHOUT REQUIRING USER CLICK (isManual=true skips duplicate filter pass & stray DETAIL_APPLY_FINISHED)
    log(`🎯 Job Matches All Filters! Auto-applying autonomously...`, 'success');
    renderDetailFloatingWidget({ state: 'auto_applying' });
    setTimeout(() => {
      handleAutoApplyOnDetailPage(true);
    }, 800);
  }

  // Standalone page check: evaluate filters and autonomously apply on matching listings
  if (window.location.pathname.includes('/job-listings') || window.location.pathname.includes('/job-desc')) {
    setTimeout(() => initializeDetailPageHandler(false), 600);
  } else if (window.location.pathname.includes('/myapply/saveApply') || window.location.href.includes('/saveApply')) {
    setTimeout(handleSaveApplyPage, 600);
  }

  let saveApplyHandled = false;

  // Dedicated handler for Naukri's saveApply error / confirmation landing page
  async function handleSaveApplyPage() {
    if (saveApplyHandled) return;
    saveApplyHandled = true;

    const ctx = await sendRuntimeMessage({ action: 'GET_TAB_CONTEXT' });
    const isPendingChild = Boolean(ctx?.isPendingDetailTab);

    let urlConfirmStatus = null;
    try {
      const sp = new URLSearchParams(window.location.search);
      const rawResp = sp.get('multiApplyResp');
      if (rawResp) {
        const parsed = JSON.parse(decodeURIComponent(rawResp));
        const entries = Object.values(parsed || {});
        if (entries.some((e) => Number(e?.status) === 200 || /success|applied/i.test(String(e?.message || e?.statusMessage || '')))) {
          urlConfirmStatus = 'confirmed';
        } else if (entries.some((e) => /limit|quota|error|fail|expired|closed/i.test(String(e?.message || e?.error || '')))) {
          urlConfirmStatus = 'error';
        }
      }
    } catch (_) {}

    const saveApplySuccessPhrases = [
      'applied successfully', 'application sent', 'successfully applied',
      'thank you for applying', 'thanks for applying', 'your application has been submitted',
      'you have applied', 'you have successfully applied', 'application submitted',
      'application has been sent', 'application received', 'applied to ',
      'job applied', 'congratulations'
    ];
    const saveApplyErrorPhrases = [
      'daily limit', 'quota exceeded', 'unable to apply', 'could not apply',
      'limit reached', 'apply limit', 'something went wrong', 'application failed',
      'job has expired', 'no longer accepting'
    ];

    const getBodyTextLower = () => ((document.body?.innerText ?? document.body?.textContent ?? '')).toLowerCase();
    let pageText = getBodyTextLower();
    const waitStart = Date.now();
    while (Date.now() - waitStart < 7500) {
      pageText = getBodyTextLower();
      const hasSuccessUi = saveApplySuccessPhrases.some((p) => pageText.includes(p)) ||
        Boolean(document.querySelector('#already-applied, .already-applied, [class*="apply-success" i], [class*="applied-success" i]'));
      const hasErrorUi = saveApplyErrorPhrases.some((p) => pageText.includes(p));
      if ((hasSuccessUi || hasErrorUi) && pageText.trim().length > 10) break;
      if (urlConfirmStatus === 'confirmed' && Date.now() - waitStart >= 1500) break;
      await sleep(350);
    }

    let saveApplyJobId = null;
    try {
      const sp = new URLSearchParams(window.location.search);
      const jobsParam = sp.get('strJobsarr');
      if (jobsParam) saveApplyJobId = String(jobsParam).split(',')[0].trim() || null;
    } catch (_) {}

    const isRejected = pageText.includes('your application was not accepted') ||
                       pageText.includes('application was not accepted') ||
                       pageText.includes('due to incomplete information') ||
                       pageText.includes('please answer all mandatory questions');

    if (isRejected) {
      log('⚠️ Application not accepted by Naukri due to incomplete mandatory questions or profile details.', 'warning');
      playAudioChime();

      updateFloatingPill('⚠️ Application Incomplete: Mandatory Questions or Profile Details Required', {
        isDone: true,
        status: 'warning',
        showStop: false,
        actionButton: {
          text: '↩️ Return to Job',
          bg: '#f59e0b',
          onClick: () => {
            if (window.history.length > 1) {
              window.history.back();
            }
          }
        }
      });

      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: {
          id: saveApplyJobId,
          title: document.title || 'Job Listing',
          company: 'Naukri Listing',
          url: window.location.href,
          reason: '⚠️ Incomplete: Naukri rejected application (Mandatory questions / profile details required)'
        }
      });

      if (isPendingChild) {
        await sendRuntimeMessage({
          action: 'DETAIL_APPLY_FINISHED',
          status: 'saved',
          reason: 'saveApply_rejected',
          keepTabOpen: Boolean(ctx?.session?.settings?.openManualTab !== false)
        });
      }
    } else if (
      urlConfirmStatus === 'confirmed' ||
      pageText.includes('applied successfully') ||
      pageText.includes('application sent') ||
      pageText.includes('successfully applied') ||
      pageText.includes('thank you for applying') ||
      pageText.includes('thanks for applying') ||
      pageText.includes('your application has been submitted') ||
      pageText.includes('you have applied') ||
      pageText.includes('you have successfully applied') ||
      pageText.includes('application submitted') ||
      pageText.includes('application has been sent') ||
      pageText.includes('application received') ||
      pageText.includes('applied to ') ||
      pageText.includes('job applied') ||
      pageText.includes('congratulations') ||
      (isPendingChild && (pageText.includes('already applied') || Boolean(document.querySelector('#already-applied, .already-applied'))))
    ) {
      log('🎉 Application confirmed on saveApply page!', 'success');
      playAudioChime();
      updateFloatingPill('🎉 Applied Successfully!', { isDone: true, status: 'success', showStop: false });

      await sendRuntimeMessage({
        action: 'JOB_APPLIED',
        job: {
          id: saveApplyJobId,
          title: (document.querySelector('h1')?.textContent || document.title || 'Job Listing').trim(),
          company: 'Naukri Listing',
          url: window.location.href.split('#')[0],
          appliedVia: 'Naukri Apply'
        }
      });

      if (isPendingChild) {
        await sendRuntimeMessage({
          action: 'DETAIL_APPLY_FINISHED',
          status: 'applied'
        });
      }
    } else {
      const isLimitOrError = urlConfirmStatus === 'error' || saveApplyErrorPhrases.some((p) => pageText.includes(p));
      const errReason = isLimitOrError
        ? 'Naukri Apply Error / Limit / Expired'
        : 'Application Status Unconfirmed (Manual Review)';
      log(`⚠️ saveApply did not confirm success (${errReason}).`, 'warning');
      updateFloatingPill(`⚠️ ${errReason}`, { isDone: true, status: 'warning', showStop: false });

      await sendRuntimeMessage({
        action: 'SAVE_JOB',
        job: {
          id: saveApplyJobId,
          title: document.title || 'Job Listing',
          company: 'Naukri Listing',
          url: window.location.href.split('#')[0],
          reason: errReason
        }
      });

      if (isPendingChild) {
        await sendRuntimeMessage({
          action: 'DETAIL_APPLY_FINISHED',
          status: 'saved',
          reason: isLimitOrError ? 'saveApply_error' : 'saveApply_unconfirmed',
          keepTabOpen: false
        });
      }
    }
  }

  // Auto-start crawler ONLY on the designated active crawl tab (never on stray Naukri tabs or while paused)
  if (!window.location.pathname.includes('/job-listings') && !window.location.pathname.includes('/job-desc') && !window.location.pathname.includes('/myapply/saveApply')) {
    setTimeout(async () => {
      const ctx = await sendRuntimeMessage({ action: 'GET_TAB_CONTEXT' });
      if (ctx?.isCrawlTab) {
        runCrawlSession();
      } else if (ctx?.session?.isRunning && ctx?.session?.isPaused && ctx?.tabId && ctx?.session?.tabId === ctx?.tabId) {
        showPausedFloatingPill();
      }
    }, 1500);
  }
})();
