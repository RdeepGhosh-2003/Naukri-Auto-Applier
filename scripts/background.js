/**
 * Naukri Automated Job Application - Background Service Worker (Manifest V3)
 * Implements Promise Queue Mutex for atomic accounting, tab navigation,
 * multi-role search queue, recruiter contact logging, and desktop notifications.
 */

// Local date key as YYYY-MM-DD
function getLocalDateKey(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const pendingDetailResolvers = new Map();
const pendingDetailFallbackTimers = new Map();
const metaStorage = (chrome.storage && chrome.storage.session) ? chrome.storage.session : chrome.storage.local;

async function getMetaMap(key) {
  try {
    const data = await metaStorage.get([key]);
    return (data && data[key] && typeof data[key] === 'object') ? data[key] : {};
  } catch (_) {
    return {};
  }
}

async function setMetaMap(key, mapObj) {
  try {
    await metaStorage.set({ [key]: mapObj });
  } catch (_) {}
}

async function getPendingDetailEntry(tabId) {
  const map = await getMetaMap('pendingDetailApplies');
  return map[String(tabId)] || null;
}

async function setPendingDetailEntry(tabId, entry) {
  const map = await getMetaMap('pendingDetailApplies');
  map[String(tabId)] = entry;
  await setMetaMap('pendingDetailApplies', map);
}

async function deletePendingDetailEntry(tabId) {
  const map = await getMetaMap('pendingDetailApplies');
  delete map[String(tabId)];
  await setMetaMap('pendingDetailApplies', map);
  if (pendingDetailFallbackTimers.has(tabId)) {
    clearTimeout(pendingDetailFallbackTimers.get(tabId));
    pendingDetailFallbackTimers.delete(tabId);
  }
  if (chrome.alarms && chrome.alarms.clear) {
    chrome.alarms.clear(`detail_timeout_${tabId}`).catch(() => {});
  }
}

function scheduleDetailTimeoutAlarm(tabId) {
  if (chrome.alarms && chrome.alarms.create) {
    chrome.alarms.create(`detail_timeout_${tabId}`, { delayInMinutes: 1.5 });
  } else {
    const tid = setTimeout(() => handleDetailApplyTimeout(tabId), 90000);
    pendingDetailFallbackTimers.set(tabId, tid);
  }
}

async function saveNotificationTab(notifId, tabId) {
  const map = await getMetaMap('notificationTabMap');
  map[notifId] = { tabId };
  const keys = Object.keys(map);
  if (keys.length > 100) {
    for (const k of keys.slice(0, keys.length - 100)) delete map[k];
  }
  await setMetaMap('notificationTabMap', map);
}

async function getNotificationTab(notifId) {
  const map = await getMetaMap('notificationTabMap');
  return map[notifId] || null;
}

// Seed default_profile.json on extension install/startup if userProfile is missing
async function ensureDefaultProfileInitialized() {
  try {
    const data = await chrome.storage.local.get(['userProfile']);
    if (!data.userProfile) {
      const res = await fetch(chrome.runtime.getURL('data/default_profile.json'));
      if (res.ok) {
        const defaultProfile = await res.json();
        await chrome.storage.local.set({ userProfile: defaultProfile });
      }
    }
  } catch (err) {
    console.warn('[Background] Could not seed default profile:', err);
  }
}

// Helper to push live log message to storage and broadcast to popup
async function appendSessionLog(message, type = 'info') {
  const timestamp = new Date().toLocaleTimeString();
  const logItem = { timestamp, message, type };

  try {
    const data = await chrome.storage.local.get(['sessionLogs']);
    const logs = data.sessionLogs || [];
    logs.push(logItem);
    if (logs.length > 200) logs.shift();

    await chrome.storage.local.set({ sessionLogs: logs });
    chrome.runtime.sendMessage({ action: 'NEW_LOG', log: logItem }).catch(() => {});
  } catch (err) {
    console.error('[Background] Failed to append log:', err);
  }
}

// ============================================================================
// 1. UNIFIED SESSION MUTEX: PREVENTS RACES ON autoApplySession & ACCOUNTING
// ============================================================================
let sessionStateQueue = Promise.resolve();

function withSessionLock(fn) {
  const next = sessionStateQueue.then(fn, fn);
  sessionStateQueue = next.catch(err => console.error('[Background] Session mutex error:', err));
  return next;
}

function updateSessionStats(delta) {
  return withSessionLock(async () => {
    try {
      const data = await chrome.storage.local.get(['autoApplySession', 'analyticsHistory']);
      const session = data.autoApplySession || {
        isRunning: false,
        stats: { scanned: 0, applied: 0, saved: 0, skipped: 0 }
      };
      session.stats = session.stats || { scanned: 0, applied: 0, saved: 0, skipped: 0 };
      session.skipReasons = session.skipReasons || {};

      const sessionSavedDelta = delta.savedSession !== undefined ? delta.savedSession : (delta.saved || 0);
      const historySavedDelta = delta.savedHistory !== undefined ? delta.savedHistory : (delta.saved || 0);

      if (delta.applied) session.stats.applied = (session.stats.applied || 0) + delta.applied;
      if (sessionSavedDelta) session.stats.saved = Math.max(0, (session.stats.saved || 0) + sessionSavedDelta);
      if (delta.skipped) {
        session.stats.skipped = (session.stats.skipped || 0) + delta.skipped;
        if (delta.reason) {
          session.skipReasons[delta.reason] = (session.skipReasons[delta.reason] || 0) + delta.skipped;
        }
      }

      // ENFORCE MATHEMATICAL INVARIANT:
      session.stats.scanned = (session.stats.applied || 0) + (session.stats.saved || 0) + (session.stats.skipped || 0);

      const today = getLocalDateKey();
      const history = data.analyticsHistory || {};
      if (!history[today]) {
        history[today] = {
          date: today,
          scanned: 0,
          applied: 0,
          saved: 0,
          skipped: 0,
          sessions: session.isRunning ? 1 : 0,
          skipReasons: {},
          lastUpdated: Date.now()
        };
      }
      history[today].skipReasons = history[today].skipReasons || {};

      if (delta.applied) history[today].applied = (history[today].applied || 0) + delta.applied;
      if (historySavedDelta) history[today].saved = Math.max(0, (history[today].saved || 0) + historySavedDelta);
      if (delta.skipped) {
        history[today].skipped = (history[today].skipped || 0) + delta.skipped;
        if (delta.reason) {
          history[today].skipReasons[delta.reason] = (history[today].skipReasons[delta.reason] || 0) + delta.skipped;
        }
      }

      history[today].scanned = (history[today].applied || 0) + (history[today].saved || 0) + (history[today].skipped || 0);
      history[today].lastUpdated = Date.now();

      await chrome.storage.local.set({
        autoApplySession: session,
        analyticsHistory: history
      });

      // Update badge
      if (session.isRunning && !session.isPaused) {
        chrome.action.setBadgeText({ text: String(session.stats.applied || 0) }).catch(() => {});
        chrome.action.setBadgeBackgroundColor({ color: '#059669' }).catch(() => {});
      }

      chrome.runtime.sendMessage({
        action: 'STATS_UPDATED',
        stats: session.stats,
        skipReasons: session.skipReasons,
        maxJobs: session.settings?.maxJobsPerSession || 25
      }).catch(() => {});

      chrome.runtime.sendMessage({
        action: 'ANALYTICS_UPDATED',
        history
      }).catch(() => {});
    } catch (err) {
      console.error('[Background] Stats mutex error:', err);
    }
  });
}

/**
 * Self-healing reconciliation algorithm for legacy/interrupted counts
 */
async function reconcileAnalyticsHistory() {
  try {
    const data = await chrome.storage.local.get(['autoApplySession', 'analyticsHistory']);
    let modified = false;

    if (data.autoApplySession?.stats) {
      const s = data.autoApplySession.stats;
      const expected = (s.applied || 0) + (s.saved || 0) + (s.skipped || 0);
      if (s.scanned !== expected) {
        s.scanned = expected;
        modified = true;
      }
    }

    if (data.analyticsHistory) {
      for (const dateKey of Object.keys(data.analyticsHistory)) {
        const rec = data.analyticsHistory[dateKey];
        const expected = (rec.applied || 0) + (rec.saved || 0) + (rec.skipped || 0);
        if (rec.scanned !== expected) {
          rec.scanned = expected;
          modified = true;
        }
      }
    }

    if (modified) {
      await chrome.storage.local.set({
        autoApplySession: data.autoApplySession,
        analyticsHistory: data.analyticsHistory
      });
      console.log('[Background] Historical records reconciled.');
    }
  } catch (err) {
    console.error('[Background] Reconciliation error:', err);
  }
}

// ============================================================================
// 2. NAUKRI SEARCH URL BUILDER
// ============================================================================
function buildNaukriSearchUrl(query, location, experience, freshness) {
  const cleanQ = (query || 'Data Analyst').trim();
  const cleanLoc = (location || '').trim();

  // Create clean URL slugs
  const slugQ = cleanQ.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'data-analyst';

  // Strip Indian state/country tokens so "Bengaluru, Karnataka" produces valid "jobs-in-bengaluru"
  const stateNames = new Set([
    'karnataka', 'maharashtra', 'telangana', 'tamil nadu', 'uttar pradesh',
    'haryana', 'west bengal', 'gujarat', 'rajasthan', 'kerala', 'punjab',
    'madhya pradesh', 'andhra pradesh', 'odisha', 'bihar', 'jharkhand',
    'assam', 'chhattisgarh', 'uttarakhand', 'himachal pradesh', 'goa', 'india', 'all india'
  ]);
  const locParts = cleanLoc
    .split(/[,;]/)
    .map(p => p.trim())
    .filter(p => p && !stateNames.has(p.toLowerCase()));

  let slugLoc = '';
  let multiLocations = null;
  if (locParts.length === 1) {
    slugLoc = locParts[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (slugLoc === 'bangalore') slugLoc = 'bengaluru';
  } else if (locParts.length > 1) {
    multiLocations = locParts.join(', ');
  } else if (/all\s*india|^india$/i.test(cleanLoc)) {
    slugLoc = 'india';
  }

  let baseUrl = '';
  if (slugLoc) {
    baseUrl = `https://www.naukri.com/${slugQ}-jobs-in-${slugLoc}`;
  } else {
    baseUrl = `https://www.naukri.com/${slugQ}-jobs`;
  }

  const params = new URLSearchParams();
  if (multiLocations) {
    params.set('location', multiLocations);
  }

  // Freshness (Job Age): '1' (24h), '3', '7', '15', '30' or 'all'
  const cleanFreshness = freshness !== undefined && freshness !== null ? String(freshness).trim() : '1';
  if (cleanFreshness && cleanFreshness !== 'all' && cleanFreshness !== '0') {
    params.set('jobAge', cleanFreshness);
  }

  if (experience !== undefined && experience !== null && experience !== '') {
    params.set('experience', String(experience));
  }

  const queryString = params.toString();
  return queryString ? `${baseUrl}?${queryString}` : baseUrl;
}

// ============================================================================
// 3. SESSION MANAGEMENT & MULTI-ROLE QUEUE
// ============================================================================
async function handleStartAutoApply(settings) {
  await reconcileAnalyticsHistory();

  const normalizedSettings = {
    ...(settings || {}),
    targetJobQuery: (settings?.targetJobQuery || '').trim() || 'Data Analyst, MIS Analyst, BI Analyst',
    scanRecommendedJobs: settings?.scanRecommendedJobs !== false
  };

  const queryQueue = normalizedSettings.targetJobQuery
    .split(/[,;]/)
    .map(q => q.trim())
    .filter(q => q.length > 0);

  const initialQuery = queryQueue[0] || 'Data Analyst';
  const initialUrl = buildNaukriSearchUrl(
    initialQuery,
    normalizedSettings.targetLocation,
    normalizedSettings.userYearsExp,
    normalizedSettings.jobFreshness
  );

  const session = {
    isRunning: true,
    isPaused: false,
    startedAt: Date.now(),
    phase: 'search',
    recommendedTabIndex: 0,
    settings: normalizedSettings,
    queryQueue,
    currentQueryIndex: 0,
    processedJobIds: [],
    stats: { scanned: 0, applied: 0, saved: 0, skipped: 0 },
    skipReasons: {
      ai_spam: 0,
      title_relevance: 0,
      freshness: 0,
      blacklist: 0,
      company: 0,
      location: 0,
      salary: 0,
      experience: 0,
      already_applied: 0,
      already_saved: 0,
      easy_apply: 0,
      unrecognized: 0
    }
  };

  // Create or navigate tab
  const tab = await chrome.tabs.create({ url: initialUrl, active: true });
  session.tabId = tab.id;

  await withSessionLock(async () => {
    await chrome.storage.local.set({ autoApplySession: session });
  });
  const freshnessLabel = normalizedSettings.jobFreshness === 'all'
    ? 'All time'
    : (normalizedSettings.jobFreshness ? `Last ${normalizedSettings.jobFreshness} day(s)` : 'Last 1 day');
  await appendSessionLog(`🚀 Auto-Apply session started for query: "${initialQuery}" in "${normalizedSettings.targetLocation || 'All India'}" (${freshnessLabel})`, 'info');
  await appendSessionLog(
    `🛡️ Active Rules: TitleFilter=${normalizedSettings.matchTitleRelevance !== false ? 'ON' : 'OFF ⚠️'}, SpamBlock=${normalizedSettings.blockAiSpam !== false ? 'ON' : 'OFF ⚠️'}, StrictCity=${normalizedSettings.strictLocation ? 'ON' : 'OFF'}, MaxExp=${normalizedSettings.userYearsExp ?? 1}y`,
    normalizedSettings.matchTitleRelevance === false || normalizedSettings.blockAiSpam === false ? 'warning' : 'info'
  );

  chrome.action.setBadgeText({ text: '0' });
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });

  return { success: true, tabId: tab.id };
}

async function handleStopAutoApply() {
  const session = await withSessionLock(async () => {
    const data = await chrome.storage.local.get(['autoApplySession']);
    const s = data.autoApplySession;
    if (!s) return null;
    s.isRunning = false;
    s.isPaused = false;
    await chrome.storage.local.set({ autoApplySession: s });
    return s;
  });
  if (!session) return { success: true };

  await appendSessionLog(`⏹️ Session stopped by user. Applied: ${session.stats?.applied || 0}, Saved: ${session.stats?.saved || 0}, Skipped: ${session.stats?.skipped || 0}`, 'warning');

  chrome.action.setBadgeText({ text: '' });
  chrome.runtime.sendMessage({ action: 'SESSION_STOPPED', session }).catch(() => {});

  if (session.tabId) {
    chrome.tabs.sendMessage(session.tabId, { action: 'HALT_ENGINE' }).catch(() => {});
  }

  return { success: true };
}

async function handlePauseAutoApply() {
  const session = await withSessionLock(async () => {
    const data = await chrome.storage.local.get(['autoApplySession']);
    const s = data.autoApplySession;
    if (!s || !s.isRunning) return null;
    s.isPaused = true;
    await chrome.storage.local.set({ autoApplySession: s });
    return s;
  });
  if (!session) return { success: false, error: 'No active session' };

  await appendSessionLog(`⏸️ Auto-Apply session paused by user. Open manual tabs remain untouched; click Resume to continue scanning.`, 'warning');
  chrome.action.setBadgeText({ text: 'II' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' }).catch(() => {});
  chrome.runtime.sendMessage({ action: 'SESSION_PAUSED', session }).catch(() => {});

  if (session.tabId) {
    chrome.tabs.sendMessage(session.tabId, { action: 'PAUSE_ENGINE' }).catch(() => {});
  }

  return { success: true, session };
}

async function handleResumeAutoApply() {
  const session = await withSessionLock(async () => {
    const data = await chrome.storage.local.get(['autoApplySession']);
    const s = data.autoApplySession;
    if (!s) return null;
    s.isPaused = false;
    s.isRunning = true;
    await chrome.storage.local.set({ autoApplySession: s });
    return s;
  });
  if (!session) return { success: false, error: 'No active session' };

  await appendSessionLog(`▶️ Auto-Apply session resumed. Continuing search...`, 'info');
  chrome.action.setBadgeText({ text: String(session.stats?.applied || 0) }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: '#059669' }).catch(() => {});
  chrome.runtime.sendMessage({ action: 'SESSION_RESUMED', session }).catch(() => {});

  // Restart alarms & notify any paused child detail tabs, then the main crawl tab
  const pendingMap = await getMetaMap('pendingDetailApplies');
  let pendingModified = false;
  for (const [idStr, entry] of Object.entries(pendingMap)) {
    const childTabId = Number(idStr);
    if (entry?.pausedForCaptcha) {
      entry.pausedForCaptcha = false;
      pendingMap[idStr] = entry;
      pendingModified = true;
      scheduleDetailTimeoutAlarm(childTabId);
    }
    chrome.tabs.sendMessage(childTabId, { action: 'RESUME_AUTO_APPLY' }).catch(() => {});
  }
  if (pendingModified) {
    await setMetaMap('pendingDetailApplies', pendingMap);
  }

  if (session.tabId) {
    chrome.tabs.sendMessage(session.tabId, { action: 'RESUME_AUTO_APPLY' }).catch(() => {});
  }

  return { success: true };
}

async function handleQueryResultsFinished(senderTabId = null, recommendedJobsUrl = null) {
  const outcome = await withSessionLock(async () => {
    const data = await chrome.storage.local.get(['autoApplySession']);
    const session = data.autoApplySession;
    if (!session || !session.isRunning || session.isPaused) return { action: 'noop' };
    if (senderTabId && session.tabId && senderTabId !== session.tabId) {
      console.log(`[Background] Ignoring QUERY_RESULTS_FINISHED from non-session tab ${senderTabId} (active crawl tab is ${session.tabId})`);
      return { action: 'noop' };
    }

    if (session.phase === 'recommended_jobs') {
      return { action: 'complete' };
    }

    const queue = session.queryQueue || [];
    const startIdx = session.currentQueryIndex || 0;
    const finishedRole = queue[startIdx] || `Role #${startIdx + 1}`;
    let nextIndex = startIdx + 1;
    while (nextIndex < queue.length && !queue[nextIndex]) {
      nextIndex++;
    }

    if (nextIndex < queue.length) {
      session.currentQueryIndex = nextIndex;
      const nextQuery = queue[nextIndex];
      const nextUrl = buildNaukriSearchUrl(
        nextQuery,
        session.settings.targetLocation,
        session.settings.userYearsExp,
        session.settings.jobFreshness
      );
      await chrome.storage.local.set({ autoApplySession: session });
      return {
        action: 'navigate',
        tabId: session.tabId,
        url: nextUrl,
        logMsg: `🔄 Finished role #${startIdx + 1} ("${finishedRole}"). Advancing search queue to "${nextQuery}"...`
      };
    }

    if (session.settings?.scanRecommendedJobs !== false) {
      session.phase = 'recommended_jobs';
      session.recommendedTabIndex = 0;
      let targetRecUrl = 'https://www.naukri.com/mnjuser/recommendedjobs';
      if (recommendedJobsUrl && /^https:\/\/[^/]*naukri\.com\//i.test(recommendedJobsUrl) && /recommendedjobs/i.test(recommendedJobsUrl)) {
        targetRecUrl = recommendedJobsUrl;
      }
      await chrome.storage.local.set({ autoApplySession: session });
      return {
        action: 'navigate',
        tabId: session.tabId,
        url: targetRecUrl,
        logMsg: '🧭 Search queue finished! Opening "Jobs" (Recommended Jobs) to scan Applies, Handpicked, Searches, Profile, Preferences & You might like...'
      };
    }

    return { action: 'complete' };
  });

  if (outcome.action === 'complete') {
    await handleSessionCompleted();
  } else if (outcome.action === 'navigate') {
    await appendSessionLog(outcome.logMsg, 'info');
    if (outcome.tabId) {
      await chrome.tabs.update(outcome.tabId, { url: outcome.url, active: true });
    } else {
      const tab = await chrome.tabs.create({ url: outcome.url, active: true });
      await withSessionLock(async () => {
        const d = await chrome.storage.local.get(['autoApplySession']);
        if (d.autoApplySession) {
          d.autoApplySession.tabId = tab.id;
          await chrome.storage.local.set({ autoApplySession: d.autoApplySession });
        }
      });
    }
  }
}

async function handleSessionCompleted() {
  const session = await withSessionLock(async () => {
    const data = await chrome.storage.local.get(['autoApplySession']);
    const s = data.autoApplySession;
    if (!s) return null;
    s.isRunning = false;
    await chrome.storage.local.set({ autoApplySession: s });
    return s;
  });
  if (!session) return;

  await appendSessionLog(`🎉 All queue roles completed! Total Applied: ${session.stats?.applied || 0}, Saved: ${session.stats?.saved || 0}`, 'success');

  chrome.action.setBadgeText({ text: 'DONE' });
  chrome.action.setBadgeBackgroundColor({ color: '#059669' });

  if (session.tabId) {
    chrome.tabs.sendMessage(session.tabId, { action: 'SESSION_COMPLETED' }).catch(() => {});
  }

  chrome.runtime.sendMessage({ action: 'SESSION_COMPLETED', stats: session.stats }).catch(() => {});
}

// ============================================================================
// 4. RECORD SAVED & APPLIED JOBS (WITH CONTACT INFO, MUTEX & DEDUP)
// ============================================================================
let storageWriteQueue = Promise.resolve();

function withStorageWriteLock(fn) {
  const next = storageWriteQueue.then(fn, fn);
  storageWriteQueue = next.catch(() => {});
  return next;
}

function handleSaveJob(job) {
  return withStorageWriteLock(async () => {
    try {
      const data = await chrome.storage.local.get(['savedJobs', 'autoApplySession']);
      const savedJobs = data.savedJobs || [];
      const sessionStartedAt = data.autoApplySession?.startedAt || null;

      const normSaveUrl = normalizeJobUrl(job.url);
      const saveUrlKey = normalizeJobUrlKey(normSaveUrl);
      const existingIdx = savedJobs.findIndex(j =>
        (j.id && job.id && String(j.id) === String(job.id)) ||
        (saveUrlKey && normalizeJobUrlKey(j.url) === saveUrlKey)
      );

      if (existingIdx === -1) {
        const newJob = {
          ...job,
          url: normSaveUrl || job.url,
          savedDateKey: getLocalDateKey(),
          savedSessionStartedAt: sessionStartedAt,
          savedAt: new Date().toLocaleString('en-US', {
            year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit'
          })
        };
        savedJobs.unshift(newJob);
        if (savedJobs.length > 2000) savedJobs.length = 2000;

        await chrome.storage.local.set({ savedJobs });
        await updateSessionStats({ saved: 1 });

        const contactNote = job.contactInfo?.email || job.contactInfo?.phone
          ? ` [📞 ${job.contactInfo.email || ''} ${job.contactInfo.phone || ''}]`
          : '';
        await appendSessionLog(`📋 Saved Job: "${job.title}" at "${job.company}" (${job.reason || 'Manual Review'})${contactNote}`, 'info');
        return { success: true, isNew: true };
      } else {
        const existing = savedJobs[existingIdx];
        let updated = false;
        if (!existing.id && job.id) { existing.id = job.id; updated = true; }
        if (!existing.location && job.location) { existing.location = job.location; updated = true; }
        if (!existing.salary && job.salary) { existing.salary = job.salary; updated = true; }
        if ((!existing.contactInfo || !existing.contactInfo.hasContact) && job.contactInfo?.hasContact) {
          existing.contactInfo = job.contactInfo;
          updated = true;
        }
        if (updated) {
          await chrome.storage.local.set({ savedJobs });
        }

        await updateSessionStats({ skipped: 1, reason: 'already_saved' });
        await appendSessionLog(`ℹ️ Already in Saved Jobs: "${job.title || existing.title}" at "${job.company || existing.company}" (skipped duplicate).`, 'info');
        return { success: true, isNew: false };
      }
    } catch (err) {
      console.error('[Background] Save job error:', err);
      return { success: false, error: err.message };
    }
  });
}

function normalizeJobUrl(url) {
  return String(url || '').split('#')[0].split('?')[0].trim();
}

function normalizeJobUrlKey(url) {
  return normalizeJobUrl(url).toLowerCase();
}

function isGenericTitleValue(title) {
  if (!title) return true;
  const trimmed = String(title).trim();
  const lower = trimmed.toLowerCase();
  return (
    trimmed === 'Job' ||
    trimmed === 'Job Listing' ||
    lower.includes('naukri.com') ||
    /^(apply\s*confirmation|application\s*confirmation|saveapply|naukri)$/i.test(trimmed) ||
    lower.startsWith('apply confirmation')
  );
}

async function enrichJobWithPendingContext(job, tabId) {
  const pending = tabId ? await getPendingDetailEntry(tabId) : null;
  if (!pending || !pending.job) return job;
  const p = pending.job;
  const genericTitle = isGenericTitleValue(job.title);
  const genericCompany = !job.company || job.company === 'Company' || job.company === 'Naukri Listing';
  return {
    ...p,
    ...job,
    id: job.id || p.id,
    title: genericTitle ? (p.title || job.title) : job.title,
    company: genericCompany ? (p.company || job.company) : job.company,
    location: job.location || p.location,
    salary: job.salary || p.salary,
    url: (job.url && !job.url.includes('/saveApply')) ? job.url : (p.url || job.url),
    contactInfo: (job.contactInfo && job.contactInfo.hasContact) ? job.contactInfo : (p.contactInfo || job.contactInfo)
  };
}

function handleJobApplied(job) {
  return withStorageWriteLock(async () => {
  try {
    const data = await chrome.storage.local.get(['appliedJobs', 'savedJobs', 'autoApplySession']);
    const appliedJobs = data.appliedJobs || [];
    const savedJobs = data.savedJobs || [];
    const curSessionStartedAt = data.autoApplySession?.startedAt || null;
    const todayKey = getLocalDateKey();

    const normUrlKey = normalizeJobUrlKey(job.url);
    const matchingSavedIdx = savedJobs.findIndex(j =>
      (j.id && job.id && String(j.id) === String(job.id)) ||
      (normUrlKey && !normUrlKey.includes('/saveapply') && normalizeJobUrlKey(j.url) === normUrlKey)
    );
    const matchedSaved = matchingSavedIdx !== -1 ? savedJobs[matchingSavedIdx] : null;

    let enrichedJob = { ...job };
    if (matchedSaved) {
      const genericCompany = !job.company || job.company === 'Company' || job.company === 'Naukri Listing';
      enrichedJob = {
        ...matchedSaved,
        ...job,
        id: job.id || matchedSaved.id,
        title: isGenericTitleValue(job.title) ? (matchedSaved.title || job.title) : job.title,
        company: genericCompany ? (matchedSaved.company || job.company) : job.company,
        location: job.location || matchedSaved.location,
        salary: job.salary || matchedSaved.salary,
        url: (job.url && !job.url.includes('/saveApply')) ? job.url : (matchedSaved.url || job.url),
        contactInfo: (job.contactInfo && job.contactInfo.hasContact) ? job.contactInfo : (matchedSaved.contactInfo || job.contactInfo)
      };
    }
    // Never carry over saved-job failure/timeout reasons into appliedJobs
    delete enrichedJob.reason;
    delete enrichedJob.savedDateKey;
    delete enrichedJob.savedSessionStartedAt;

    const finalNormUrl = normalizeJobUrl(enrichedJob.url);
    const finalNormUrlKey = normalizeJobUrlKey(finalNormUrl);
    const exists = appliedJobs.some(j =>
      (j.id && enrichedJob.id && String(j.id) === String(enrichedJob.id)) ||
      (finalNormUrlKey && normalizeJobUrlKey(j.url) === finalNormUrlKey)
    );
    let recordedJob = null;
    if (!exists) {
      recordedJob = {
        ...enrichedJob,
        url: finalNormUrl || enrichedJob.url,
        appliedAt: new Date().toLocaleString('en-US', {
          year: 'numeric', month: 'short', day: 'numeric',
          hour: '2-digit', minute: '2-digit'
        })
      };
      appliedJobs.unshift(recordedJob);
      if (appliedJobs.length > 2000) appliedJobs.length = 2000;

      await chrome.storage.local.set({ appliedJobs });
    } else {
      recordedJob = appliedJobs.find(j =>
        (j.id && enrichedJob.id && String(j.id) === String(enrichedJob.id)) ||
        (finalNormUrlKey && normalizeJobUrlKey(j.url) === finalNormUrlKey)
      ) || enrichedJob;
    }

    // If this job was previously saved for manual completion/retry, promote it to Applied.
    // Only decrement current session / today's saved counts when the job was actually saved in that session / day.
    let promotedFromSaved = false;
    let decSessionSaved = 0;
    let decHistorySaved = 0;
    if (matchingSavedIdx !== -1 && /incomplete|timeout|login|rejected|manual|failed|detail|apply\s*button|unconfirmed|error/i.test(String(matchedSaved.reason || ''))) {
      if (!matchedSaved.savedSessionStartedAt || matchedSaved.savedSessionStartedAt === curSessionStartedAt) {
        decSessionSaved = -1;
      }
      if (!matchedSaved.savedDateKey || matchedSaved.savedDateKey === todayKey) {
        decHistorySaved = -1;
      }
      savedJobs.splice(matchingSavedIdx, 1);
      await chrome.storage.local.set({ savedJobs });
      promotedFromSaved = true;
    }

    // Update stats atomically (avoid double-counting if already in appliedJobs)
    if (!exists) {
      await updateSessionStats(
        promotedFromSaved
          ? { applied: 1, savedSession: decSessionSaved, savedHistory: decHistorySaved }
          : { applied: 1 }
      );
    }

    const locPart = recordedJob.location ? ` (${recordedJob.location})` : '';
    const viaPart = recordedJob.appliedVia ? ` [${recordedJob.appliedVia}]` : '';
    await appendSessionLog(`✅ Applied: "${recordedJob.title}" at "${recordedJob.company}"${locPart}${viaPart}!`, 'success');
    chrome.runtime.sendMessage({ action: 'APPLIED_JOB_RECORDED', job: recordedJob }).catch(() => {});

    // Also if job had direct recruiter contact, save a copy in savedJobs tagged as Contact Available!
    if (recordedJob.contactInfo?.email || recordedJob.contactInfo?.phone) {
      const sData = await chrome.storage.local.get(['savedJobs']);
      const sJobs = sData.savedJobs || [];
      if (!sJobs.some(j =>
        (j.id && recordedJob.id && String(j.id) === String(recordedJob.id)) ||
        (finalNormUrlKey && normalizeJobUrlKey(j.url) === finalNormUrlKey)
      )) {
        sJobs.unshift({
          ...recordedJob,
          reason: 'Applied + 📞 Direct Recruiter Contact',
          savedDateKey: todayKey,
          savedSessionStartedAt: curSessionStartedAt,
          savedAt: new Date().toLocaleString('en-US', {
            year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit'
          })
        });
        await chrome.storage.local.set({ savedJobs: sJobs });
      }
    }

    return { success: true, job: recordedJob };
  } catch (err) {
    console.error('[Background] Job applied error:', err);
    return { success: false, error: err.message };
  }
  });
}

// ============================================================================
// 4B. DETAIL PAGE APPLICATION IN CHILD TAB (FULL-PAGE LISTING ORCHESTRATION)
// ============================================================================
async function handleDetailApplyTimeout(childTabId) {
  const timedOutEntry = await getPendingDetailEntry(childTabId);
  if (!timedOutEntry) return;
  await deletePendingDetailEntry(childTabId);

  const job = timedOutEntry.job;
  const keepOnTimeout = timedOutEntry?.settings?.openManualTab !== false;
  if (!keepOnTimeout) {
    try { await chrome.tabs.remove(childTabId); } catch (_) {}
    await appendSessionLog(`⚠️ Timeout waiting for application on "${job.title}". Saving to Saved Jobs.`, 'warning');
  } else {
    const notifId = `timeout_${childTabId}_${Date.now()}`;
    await saveNotificationTab(notifId, childTabId);
    if (chrome.notifications && chrome.notifications.create) {
      try {
        chrome.notifications.create(notifId, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icons/icon48.png'),
          title: '⏱️ Finish Application in New Tab',
          message: `"${job.title}" at "${job.company}" stayed open for manual completion.`,
          priority: 1
        });
      } catch (_) {}
    }
    await appendSessionLog(`⏱️ Page for "${job.title}" took >90s — left open in new tab while scanner continues.`, 'warning');
  }
  await handleSaveJob({
    ...job,
    reason: 'Application Timeout (Manual Review Required)'
  });
  const resolver = pendingDetailResolvers.get(childTabId);
  if (resolver) {
    pendingDetailResolvers.delete(childTabId);
    resolver({ status: 'saved', reason: 'timeout' });
  }
}

async function handleApplyJobInTab(job, senderTabId, settings = {}) {
  return new Promise(async (resolve) => {
    try {
      let targetUrl = job.url || '';
      if (!targetUrl.startsWith('http')) {
        targetUrl = `https://www.naukri.com${targetUrl.startsWith('/') ? '' : '/'}${targetUrl}`;
      }

      // Append #autoApply=true to URL hash
      if (targetUrl.includes('#')) {
        targetUrl = targetUrl.replace(/#.*$/, '#autoApply=true');
      } else {
        targetUrl = `${targetUrl}#autoApply=true`;
      }

      await appendSessionLog(`🌐 Opening listing in detail tab: "${job.title}" at "${job.company}" to click Apply...`, 'info');

      // Create child tab in background right next to search tab (retry without openerTabId if Chrome rejects cross-window opener)
      let childTab = null;
      const createOpts = { url: targetUrl, active: false };
      if (senderTabId) createOpts.openerTabId = senderTabId;
      try {
        childTab = await chrome.tabs.create(createOpts);
      } catch (openErr) {
        if (createOpts.openerTabId !== undefined) {
          childTab = await chrome.tabs.create({ url: targetUrl, active: false });
        } else {
          throw openErr;
        }
      }

      await setPendingDetailEntry(childTab.id, {
        job,
        settings,
        sourceTabId: senderTabId,
        startedAt: Date.now(),
        pausedForCaptcha: false
      });
      pendingDetailResolvers.set(childTab.id, resolve);
      scheduleDetailTimeoutAlarm(childTab.id);
    } catch (err) {
      console.error('[Background] Failed to launch detail apply tab:', err);
      await appendSessionLog(`⚠️ Could not open detail tab for "${job.title}": ${err?.message || err}`, 'warning');
      await updateSessionStats({ skipped: 1, reason: 'unrecognized' });
      resolve({ status: 'skipped', reason: 'tab_create_failed' });
    }
  });
}

async function handleDetailApplyFinished(childTabId, request) {
  const entry = await getPendingDetailEntry(childTabId);
  if (entry) {
    await deletePendingDetailEntry(childTabId);

    // Keep job needing manual details open in its new tab WITHOUT pausing or halting the main scanner.
    const rawOpenPref = entry.settings?.openManualTab !== undefined
      ? entry.settings.openManualTab
      : request.settings?.openManualTab;
    const isOpenManualTabEnabled = rawOpenPref !== undefined ? Boolean(rawOpenPref) : true;

    const shouldKeepTabOpen = Boolean(
      isOpenManualTabEnabled &&
      request.keepTabOpen &&
      request.status !== 'company_site' &&
      request.status !== 'applied' &&
      request.status !== 'skipped'
    );

    if (shouldKeepTabOpen) {
      // Keep the new tab open in the background so user can fill details while scanner continues uninterrupted
      const notifId = `manual_${childTabId}_${Date.now()}`;
      await saveNotificationTab(notifId, childTabId);

      if (chrome.notifications && chrome.notifications.create) {
        try {
          chrome.notifications.create(notifId, {
            type: 'basic',
            iconUrl: chrome.runtime.getURL('icons/icon48.png'),
            title: '✍️ Needs Your Details (Opened in New Tab)',
            message: `"${entry.job.title}" at "${entry.job.company}" requires your input. Scanner continues in background.`,
            priority: 1
          });
        } catch (_) {}
      }

      await appendSessionLog(
        `🗂️ Opened in new tab for you to fill: "${entry.job.title}" at "${entry.job.company}". Scanner continuing...`,
        'warning'
      );
    } else {
      // Close child tab cleanly for company_site, applied, skipped, or when openManualTab is disabled
      try {
        await chrome.tabs.remove(childTabId);
      } catch (_) {}
    }

    const resolver = pendingDetailResolvers.get(childTabId);
    if (resolver) {
      pendingDetailResolvers.delete(childTabId);
      resolver({ status: request.status, reason: request.reason });
    }
    return { success: true };
  }
  return { success: false, error: 'No pending detail apply found for tab' };
}

// ============================================================================
// 5. RUNTIME MESSAGE DISPATCHER
// ============================================================================
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'START_AUTO_APPLY') {
    handleStartAutoApply(request.settings)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'STOP_AUTO_APPLY') {
    handleStopAutoApply()
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'QUERY_RESULTS_FINISHED') {
    handleQueryResultsFinished(sender.tab?.id || null, request.recommendedJobsUrl || null)
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'RECOMMENDED_JOBS_FINISHED') {
    chrome.storage.local.get(['autoApplySession']).then(async (data) => {
      const s = data.autoApplySession;
      if (sender.tab?.id && s?.tabId && sender.tab.id !== s.tabId) {
        sendResponse({ success: false, ignored: true });
        return;
      }
      await handleSessionCompleted();
      sendResponse({ success: true });
    }).catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'SESSION_COMPLETED') {
    handleSessionCompleted()
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'GET_TAB_CONTEXT') {
    Promise.all([
      chrome.storage.local.get(['autoApplySession']),
      sender.tab?.id ? getPendingDetailEntry(sender.tab.id) : Promise.resolve(null)
    ]).then(([data, pendingEntry]) => {
      const session = data.autoApplySession || null;
      const tabId = sender.tab?.id || null;
      const isCrawlTab = Boolean(session && session.isRunning && !session.isPaused && tabId && session.tabId === tabId);
      const isPendingDetailTab = Boolean(pendingEntry);
      sendResponse({ tabId, isCrawlTab, isPendingDetailTab, session });
    }).catch(() => sendResponse({ tabId: sender.tab?.id || null, isCrawlTab: false, isPendingDetailTab: false, session: null }));
    return true;
  }

  if (request.action === 'UPDATE_SESSION_FIELDS') {
    withSessionLock(async () => {
      const data = await chrome.storage.local.get(['autoApplySession']);
      const s = data.autoApplySession;
      if (!s) return { success: false };
      if (request.addProcessedJobId) {
        const cleanId = String(request.addProcessedJobId);
        s.processedJobIds = s.processedJobIds || [];
        if (!s.processedJobIds.includes(cleanId)) s.processedJobIds.push(cleanId);
      }
      if (request.recommendedTabIndex !== undefined && Number.isInteger(request.recommendedTabIndex)) {
        s.recommendedTabIndex = request.recommendedTabIndex;
      }
      if (request.mergeSettings && typeof request.mergeSettings === 'object' && s.isRunning) {
        s.settings = { ...(s.settings || {}), ...request.mergeSettings };
      }
      await chrome.storage.local.set({ autoApplySession: s });
      return { success: true, session: s };
    })
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'UPDATE_STATS') {
    updateSessionStats(request.delta || {})
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'SAVE_JOB' && request.job) {
    enrichJobWithPendingContext(request.job, sender.tab?.id)
      .then(enrichedSave => handleSaveJob(enrichedSave))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'JOB_APPLIED' && request.job) {
    enrichJobWithPendingContext(request.job, sender.tab?.id)
      .then(enrichedApplied => handleJobApplied(enrichedApplied))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'APPEND_LOG') {
    appendSessionLog(request.message, request.logType || 'info')
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'RECONCILE_STATS') {
    reconcileAnalyticsHistory()
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'CLEAR_ANALYTICS_HISTORY') {
    chrome.storage.local.set({ analyticsHistory: {} }, () => {
      chrome.runtime.sendMessage({ action: 'ANALYTICS_UPDATED', history: {} }).catch(() => {});
      sendResponse({ success: true });
    });
    return true;
  }

  if (request.action === 'NOTIFY_CAPTCHA' && sender.tab) {
    const tabId = sender.tab.id;
    const notifId = `captcha_${tabId}_${Date.now()}`;
    (async () => {
      await saveNotificationTab(notifId, tabId);

      // Pause child tab timeout and focus tab if CAPTCHA occurs inside a background detail tab
      const pending = await getPendingDetailEntry(tabId);
      if (pending) {
        pending.pausedForCaptcha = true;
        await setPendingDetailEntry(tabId, pending);
        if (pendingDetailFallbackTimers.has(tabId)) {
          clearTimeout(pendingDetailFallbackTimers.get(tabId));
          pendingDetailFallbackTimers.delete(tabId);
        }
        if (chrome.alarms && chrome.alarms.clear) {
          chrome.alarms.clear(`detail_timeout_${tabId}`).catch(() => {});
        }
        chrome.tabs.update(tabId, { active: true }).catch(() => {});
      }

      await withSessionLock(async () => {
        const data = await chrome.storage.local.get(['autoApplySession']);
        if (data.autoApplySession && data.autoApplySession.isRunning) {
          data.autoApplySession.isPaused = true;
          await chrome.storage.local.set({ autoApplySession: data.autoApplySession });
        }
      });

      chrome.tabs.sendMessage(tabId, { action: 'PLAY_ALERT_CHIME' }).catch(() => {});

      if (chrome.notifications) {
        chrome.notifications.create(notifId, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icons/icon48.png'),
          title: '⚠️ CAPTCHA Detected on Naukri!',
          message: 'A verification challenge was detected. Click here to solve it.',
          priority: 2,
          requireInteraction: true
        });
      }
      sendResponse({ success: true });
    })().catch(() => sendResponse({ success: false }));
    return true;
  }

  // Forward message to active tab (e.g. subframe coordination)
  if (request.action === 'FORWARD_TO_ACTIVE_TAB') {
    chrome.storage.local.get(['autoApplySession'], (data) => {
      const tabId = data.autoApplySession?.tabId;
      if (tabId) {
        chrome.tabs.sendMessage(tabId, request.message, (resp) => {
          sendResponse(resp);
        });
      } else {
        sendResponse(null);
      }
    });
    return true;
  }

  if (request.action === 'PAUSE_AUTO_APPLY') {
    handlePauseAutoApply()
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'RESUME_AUTO_APPLY') {
    handleResumeAutoApply()
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'APPLY_JOB_IN_TAB' && request.job) {
    handleApplyJobInTab(request.job, sender.tab?.id, request.settings || {})
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ status: 'saved', reason: err.message }));
    return true;
  }

  if (request.action === 'DETAIL_APPLY_FINISHED' && sender.tab) {
    handleDetailApplyFinished(sender.tab.id, request)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

// Click notification switches to that tab
if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(async (notifId) => {
    const entry = await getNotificationTab(notifId);
    if (entry && entry.tabId) {
      chrome.tabs.update(entry.tabId, { active: true }).catch(() => {});
    }
  });
}

// MV3-safe alarm handler for child detail apply timeouts
if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    const m = String(alarm?.name || '').match(/^detail_timeout_(\d+)$/);
    if (m && m[1]) {
      handleDetailApplyTimeout(Number(m[1]));
    }
  });
}

// Watch for tab closure: safely clean up pending detail apply or halt session if search tab closed
chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  const entry = await getPendingDetailEntry(closedTabId);
  if (entry) {
    await deletePendingDetailEntry(closedTabId);
    const resolver = pendingDetailResolvers.get(closedTabId);
    if (resolver) {
      pendingDetailResolvers.delete(closedTabId);
      resolver({ status: 'saved', reason: 'tab_closed_manually' });
    }
  }

  const data = await chrome.storage.local.get(['autoApplySession']);
  const session = data.autoApplySession;
  if (session && session.isRunning && session.tabId === closedTabId) {
    await handleStopAutoApply();
    await appendSessionLog('⚠️ Naukri search tab was closed. Auto-Apply stopped.', 'warning');
  }
});

// Backup signal for detail tab execution when page completes loading
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const entry = await getPendingDetailEntry(tabId);
  if (entry) {
    const tabUrl = changeInfo.url || tab?.url || '';
    // Never trigger detail apply flow on saveApply confirmation/error pages or login pages
    if (/\/myapply\/saveApply|\/saveApply|nlogin\/login/i.test(tabUrl)) {
      return;
    }
    if (!tabUrl || /\/job-listings|\/job-desc/i.test(tabUrl)) {
      chrome.tabs.sendMessage(tabId, { action: 'EXECUTE_DETAIL_APPLY' }).catch(() => {});
    }
  }
});

// Initial startup reconciliation & default profile seed
chrome.runtime.onInstalled.addListener(() => {
  ensureDefaultProfileInitialized();
  reconcileAnalyticsHistory();
});
chrome.runtime.onStartup.addListener(() => {
  ensureDefaultProfileInitialized();
  reconcileAnalyticsHistory();
});
