/**
 * Naukri Automated Job Application - Popup Dashboard Controller
 * Handles session controls, live stats, multi-role query queue,
 * recruiter contact badges & filters, Q&A bank editor, analytics, and CSV exports.
 */

document.addEventListener('DOMContentLoaded', async () => {
  // Elements
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const sessionBadge = document.getElementById('session-badge');
  const btnStart = document.getElementById('btn-start');
  const btnPause = document.getElementById('btn-pause');
  const btnResume = document.getElementById('btn-resume');
  const btnStop = document.getElementById('btn-stop');
  const btnClearLogs = document.getElementById('btn-clear-logs');
  const consoleLogs = document.getElementById('console-logs');

  const metricScanned = document.getElementById('metric-scanned');
  const metricApplied = document.getElementById('metric-applied');
  const metricSaved = document.getElementById('metric-saved');
  const metricSkipped = document.getElementById('metric-skipped');

  const progressText = document.getElementById('progress-text');
  const progressBarFill = document.getElementById('progress-bar-fill');
  const dashboardRecentApplied = document.getElementById('dashboard-recent-applied');
  const dashboardRecentAppliedLink = document.getElementById('dashboard-recent-applied-link');
  const dashboardRecentAppliedMeta = document.getElementById('dashboard-recent-applied-meta');

  // Rules elements
  const ruleQuery = document.getElementById('rule-query');
  const ruleLocation = document.getElementById('rule-location');
  const ruleFreshness = document.getElementById('rule-freshness');
  const ruleExp = document.getElementById('rule-exp');
  const ruleSalary = document.getElementById('rule-salary');
  const ruleUnlistedExp = document.getElementById('rule-unlisted-exp');
  const ruleBlacklist = document.getElementById('rule-blacklist');
  const ruleCompanyBlacklist = document.getElementById('rule-company-blacklist');
  const ruleTargetResume = document.getElementById('rule-target-resume');
  const ruleStrictLocation = document.getElementById('rule-strict-location');
  const ruleSaveContact = document.getElementById('rule-save-contact');
  const ruleBlockSpam = document.getElementById('rule-block-spam');
  const ruleTitleRelevance = document.getElementById('rule-title-relevance');
  const ruleRecommendedJobs = document.getElementById('rule-recommended-jobs');
  const rulePauseUnanswered = document.getElementById('rule-pause-unanswered');
  const ruleDelay = document.getElementById('rule-delay');
  const ruleMaxJobs = document.getElementById('rule-max-jobs');
  const btnSaveRules = document.getElementById('btn-save-rules');
  const btnResetRules = document.getElementById('btn-reset-rules');
  const dashboardFilterWarning = document.getElementById('dashboard-filter-warning');
  const dashboardFilterWarningText = document.getElementById('dashboard-filter-warning-text');
  const btnFixFilters = document.getElementById('btn-fix-filters');

  // Profile elements
  const profFullName = document.getElementById('prof-fullname');
  const profPhone = document.getElementById('prof-phone');
  const profEmail = document.getElementById('prof-email');
  const profCity = document.getElementById('prof-city');
  const profCurrTitle = document.getElementById('prof-curr-title');
  const profCurrCompany = document.getElementById('prof-curr-company');
  const profYearsExp = document.getElementById('prof-years-exp');
  const profNotice = document.getElementById('prof-notice');
  const profCurrCtc = document.getElementById('prof-curr-ctc');
  const profExpectedCtc = document.getElementById('prof-expected-ctc');
  const btnSaveProfile = document.getElementById('btn-save-profile');

  // Screening Q&A elements
  const qaListContainer = document.getElementById('qa-list-container');
  const btnOpenAddQa = document.getElementById('btn-open-add-qa');
  const qaFormContainer = document.getElementById('qa-form-container');
  const qaFormTitle = document.getElementById('qa-form-title');
  const qaEditIndex = document.getElementById('qa-edit-index');
  const qaInputKeywords = document.getElementById('qa-input-keywords');
  const qaInputAnswer = document.getElementById('qa-input-answer');
  const btnCancelQa = document.getElementById('btn-cancel-qa');
  const btnSaveQa = document.getElementById('btn-save-qa');

  // Saved / Applied elements
  const viewSavedBtn = document.getElementById('view-saved-btn');
  const viewAppliedBtn = document.getElementById('view-applied-btn');
  const savedSubview = document.getElementById('saved-subview');
  const appliedSubview = document.getElementById('applied-subview');
  const savedJobsContainer = document.getElementById('saved-jobs-container');
  const appliedJobsContainer = document.getElementById('applied-jobs-container');
  const savedCountBadge = document.getElementById('saved-count-badge');
  const savedTabCount = document.getElementById('saved-tab-count');
  const appliedTabCount = document.getElementById('applied-tab-count');
  const savedSearchInput = document.getElementById('saved-search-input');
  const appliedSearchInput = document.getElementById('applied-search-input');
  const filterContactOnlyBtn = document.getElementById('filter-contact-only');
  const btnExportSaved = document.getElementById('btn-export-saved');
  const btnClearSaved = document.getElementById('btn-clear-saved');
  const btnExportApplied = document.getElementById('btn-export-applied');
  const btnClearApplied = document.getElementById('btn-clear-applied');

  // Analytics elements
  const periodBtns = document.querySelectorAll('.period-btn');
  const logsPeriodLabel = document.getElementById('logs-period-label');
  const logsSessionsCount = document.getElementById('logs-sessions-count');
  const logsProgressTitle = document.getElementById('logs-progress-title');
  const logsProgressText = document.getElementById('logs-progress-text');
  const logsProgressBarFill = document.getElementById('logs-progress-bar-fill');
  const logsMetricScanned = document.getElementById('logs-metric-scanned');
  const logsMetricApplied = document.getElementById('logs-metric-applied');
  const logsMetricSaved = document.getElementById('logs-metric-saved');
  const logsMetricSkipped = document.getElementById('logs-metric-skipped');
  const logsBreakdownContainer = document.getElementById('logs-breakdown-container');
  const logsAppliedCount = document.getElementById('logs-applied-count');
  const logsAppliedContainer = document.getElementById('logs-applied-container');
  const logsActivityContainer = document.getElementById('logs-activity-container');
  const btnExportLogs = document.getElementById('btn-export-logs');
  const btnClearHistory = document.getElementById('btn-clear-history');

  let currentLogsPeriod = 'daily';
  let filterContactOnly = false;

  // Tab switching
  const tabButtons = document.querySelectorAll('.nav-tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
      tabPanes.forEach(p => p.classList.remove('active'));

      btn.classList.add('active');
      const target = document.getElementById(btn.dataset.tab);
      if (target) target.classList.add('active');

      if (btn.dataset.tab === 'tab-saved') renderJobs();
      if (btn.dataset.tab === 'tab-logs') renderAnalytics(currentLogsPeriod);
      if (btn.dataset.tab === 'tab-profile') renderQAList();
    });
  });

  // Reconcile and load data
  chrome.runtime.sendMessage({ action: 'RECONCILE_STATS' }).catch(() => {});

  let userProfile = null;
  async function loadInitialData() {
    const data = await chrome.storage.local.get([
      'userProfile',
      'autoApplySession',
      'sessionLogs',
      'savedJobs',
      'appliedJobs',
      'theme'
    ]);

    if (data.theme === 'light') {
      document.body.setAttribute('data-theme', 'light');
      themeToggleBtn.textContent = '☀️';
    }

    if (data.userProfile) {
      userProfile = data.userProfile;
      populateProfileAndRules(userProfile);
    } else {
      fetch(chrome.runtime.getURL('data/default_profile.json'))
        .then(res => res.json())
        .then(def => {
          userProfile = def;
          chrome.storage.local.set({ userProfile: def });
          populateProfileAndRules(def);
        });
    }

    if (data.autoApplySession) {
      updateSessionUI(data.autoApplySession);
    }

    if (data.sessionLogs) {
      renderLogs(data.sessionLogs);
    }

    renderDashboardRecentApplied(data.appliedJobs || []);
    renderJobs();
    renderAnalytics('daily');
    renderLogsTabHistory();
  }

  // Populate rules and profile inputs
  function populateProfileAndRules(prof) {
    if (!prof) return;

    // Rules
    const r = prof.autoApplierSettings || {};
    ruleQuery.value = r.targetJobQuery || '';
    ruleLocation.value = r.targetLocation || '';
    ruleFreshness.value = r.jobFreshness !== undefined ? String(r.jobFreshness) : '1';
    ruleExp.value = r.userYearsExp !== undefined ? r.userYearsExp : 1;
    ruleSalary.value = r.minMonthlySalary || 25000;
    ruleUnlistedExp.value = r.unlistedExpAction || 'apply';
    ruleBlacklist.value = r.blacklistKeywords || '';
    ruleCompanyBlacklist.value = r.blockedCompanies || '';
    ruleTargetResume.value = prof.work?.targetRole?.targetResumeName || '';
    ruleStrictLocation.checked = r.strictLocation !== false;
    ruleSaveContact.checked = r.saveContactJobs !== false;
    ruleBlockSpam.checked = r.blockAiSpam !== false;
    ruleTitleRelevance.checked = r.matchTitleRelevance !== false;
    if (ruleRecommendedJobs) ruleRecommendedJobs.checked = r.scanRecommendedJobs !== false;
    rulePauseUnanswered.checked = r.openManualTab !== undefined ? Boolean(r.openManualTab) : true;
    ruleDelay.value = r.stepDelayMs || 1200;
    ruleMaxJobs.value = r.maxJobsPerSession || 25;

    updateFilterWarningBanner();

    // Profile
    const p = prof.personal || {};
    profFullName.value = p.fullName || '';
    profPhone.value = p.phone || '';
    profEmail.value = p.email || '';
    profCity.value = p.city || '';

    const w = prof.work || {};
    profCurrTitle.value = w.currentRole?.jobTitle || '';
    profCurrCompany.value = w.currentRole?.company || '';
    profYearsExp.value = (w.currentRole?.yearsExperience !== undefined && w.currentRole?.yearsExperience !== null) ? w.currentRole.yearsExperience : 1;
    profNotice.value = w.targetRole?.noticePeriod || 'Immediate';
    profCurrCtc.value = w.currentRole?.currentSalary || '';
    profExpectedCtc.value = w.targetRole?.expectedSalary || '';

    renderQAList();
  }

  // Update session controls and counters
  function updateSessionUI(session) {
    if (!session) return;
    const isRunning = Boolean(session.isRunning);
    const isPaused = Boolean(session.isPaused);

    if (isRunning && isPaused) {
      sessionBadge.textContent = 'Paused';
      sessionBadge.className = 'status-badge status-paused';
      btnStart.style.display = 'none';
      btnStart.disabled = true;
      if (btnPause) {
        btnPause.style.display = 'none';
        btnPause.disabled = true;
      }
      btnStop.disabled = false;
      btnResume.style.display = 'inline-flex';
      btnResume.disabled = false;
    } else if (isRunning) {
      sessionBadge.textContent = 'Running';
      sessionBadge.className = 'status-badge status-running';
      btnStart.style.display = 'none';
      btnStart.disabled = true;
      if (btnPause) {
        btnPause.style.display = 'inline-flex';
        btnPause.disabled = false;
      }
      btnStop.disabled = false;
      btnResume.style.display = 'none';
    } else {
      sessionBadge.textContent = 'Ready';
      sessionBadge.className = 'status-badge status-idle';
      btnStart.style.display = 'inline-flex';
      btnStart.disabled = false;
      if (btnPause) {
        btnPause.style.display = 'inline-flex';
        btnPause.disabled = true;
      }
      btnStop.disabled = true;
      btnResume.style.display = 'none';
    }

    const stats = session.stats || { scanned: 0, applied: 0, saved: 0, skipped: 0 };
    metricScanned.textContent = stats.scanned || 0;
    metricApplied.textContent = stats.applied || 0;
    metricSaved.textContent = stats.saved || 0;
    metricSkipped.textContent = stats.skipped || 0;

    const maxJobs = session.settings?.maxJobsPerSession || 25;
    progressText.textContent = `${stats.applied || 0} / ${maxJobs} Jobs`;
    const pct = Math.min(100, Math.round(((stats.applied || 0) / maxJobs) * 100));
    progressBarFill.style.width = `${pct}%`;
  }

  // Render latest applied banner on Dashboard
  function renderDashboardRecentApplied(appliedJobs = []) {
    if (!dashboardRecentApplied || !dashboardRecentAppliedLink || !dashboardRecentAppliedMeta) return;
    if (!Array.isArray(appliedJobs) || appliedJobs.length === 0) {
      dashboardRecentApplied.style.display = 'none';
      return;
    }
    const latest = appliedJobs[0];
    dashboardRecentApplied.style.display = 'flex';
    dashboardRecentAppliedLink.textContent = `${latest.title || 'Job'} — ${latest.company || 'Company'}`;
    dashboardRecentAppliedLink.href = safeHttpUrl(latest.url);
    dashboardRecentAppliedMeta.textContent = latest.appliedAt || 'Applied';
  }

  // Render logs (shared for Dashboard Terminal Log & Logs Tab Activity feed)
  function buildLogsHtml(logs) {
    if (!logs || logs.length === 0) {
      return '<div class="log-entry log-info">[System] Naukri Auto-Applier ready.</div>';
    }
    return logs.map(l => {
      const cls = l.type === 'success' ? 'log-success' :
                  l.type === 'warning' ? 'log-warning' :
                  l.type === 'error' ? 'log-error' : 'log-info';
      return `<div class="log-entry ${cls}">[${escapeHtml(l.timestamp || '')}] ${escapeHtml(l.message || '')}</div>`;
    }).join('');
  }

  function renderLogs(logs) {
    const html = buildLogsHtml(logs);
    consoleLogs.innerHTML = html;
    consoleLogs.scrollTop = consoleLogs.scrollHeight;
    if (logsActivityContainer) {
      logsActivityContainer.innerHTML = html;
      logsActivityContainer.scrollTop = logsActivityContainer.scrollHeight;
    }
  }

  function appendSingleLog(logItem) {
    const cls = logItem.type === 'success' ? 'log-success' :
                logItem.type === 'warning' ? 'log-warning' :
                logItem.type === 'error' ? 'log-error' : 'log-info';
    const text = `[${logItem.timestamp}] ${logItem.message}`;
    const div = document.createElement('div');
    div.className = `log-entry ${cls}`;
    div.textContent = text;
    consoleLogs.appendChild(div);
    consoleLogs.scrollTop = consoleLogs.scrollHeight;

    if (logsActivityContainer) {
      const div2 = document.createElement('div');
      div2.className = `log-entry ${cls}`;
      div2.textContent = text;
      logsActivityContainer.appendChild(div2);
      logsActivityContainer.scrollTop = logsActivityContainer.scrollHeight;
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function safeHttpUrl(url) {
    const raw = String(url || '').trim();
    return /^https?:\/\//i.test(raw) ? raw : '#';
  }

  function csvCell(val) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return `"${s.replace(/"/g, '""')}"`;
  }

  function updateFilterWarningBanner() {
    if (!dashboardFilterWarning || !dashboardFilterWarningText) return;
    const issues = [];
    if (!ruleQuery.value.trim()) issues.push('Target Job Titles empty');
    if (!ruleTitleRelevance.checked) issues.push('Title Relevance OFF');
    if (!ruleStrictLocation.checked) issues.push('Strict City OFF');
    if (!ruleBlockSpam.checked) issues.push('Spam Block OFF');

    if (issues.length > 0) {
      dashboardFilterWarningText.textContent = `⚠️ Unfiltered risk: ${issues.join(' · ')}`;
      dashboardFilterWarning.style.display = 'flex';
    } else {
      dashboardFilterWarning.style.display = 'none';
    }
  }

  // ===========================================================================
  // START & STOP AUTO-APPLY
  // ===========================================================================
  btnStart.addEventListener('click', async () => {
    if (!ruleQuery.value.trim()) {
      alert('Please enter at least one Target Job Title in Rules & Filters (e.g. Data Analyst, MIS Analyst, BI Analyst).');
      btnStart.disabled = false;
      return;
    }
    btnStart.disabled = true;
    sessionBadge.textContent = 'Starting...';

    // Save rules first
    await saveRulesFromInputs();

    const currentProfile = (await chrome.storage.local.get(['userProfile'])).userProfile || userProfile;
    const settings = currentProfile.autoApplierSettings || {};

    chrome.runtime.sendMessage({ action: 'START_AUTO_APPLY', settings }, (res) => {
      if (res && res.success) {
        sessionBadge.textContent = 'Running';
        sessionBadge.className = 'status-badge status-running';
        btnStart.style.display = 'none';
        if (btnPause) {
          btnPause.style.display = 'inline-flex';
          btnPause.disabled = false;
        }
        btnResume.style.display = 'none';
        btnStop.disabled = false;
      } else {
        sessionBadge.textContent = 'Failed';
        sessionBadge.className = 'status-badge status-idle';
        btnStart.style.display = 'inline-flex';
        btnStart.disabled = false;
        if (btnPause) {
          btnPause.style.display = 'inline-flex';
          btnPause.disabled = true;
        }
        alert('Failed to start session: ' + (res?.error || 'Unknown error'));
      }
    });
  });

  if (btnPause) {
    btnPause.addEventListener('click', () => {
      btnPause.disabled = true;
      sessionBadge.textContent = 'Pausing...';
      chrome.runtime.sendMessage({ action: 'PAUSE_AUTO_APPLY' }, (res) => {
        if (res && res.success) {
          sessionBadge.textContent = 'Paused';
          sessionBadge.className = 'status-badge status-paused';
          btnStart.style.display = 'none';
          btnPause.style.display = 'none';
          btnResume.style.display = 'inline-flex';
          btnResume.disabled = false;
          btnStop.disabled = false;
        } else {
          btnPause.disabled = false;
          chrome.storage.local.get(['autoApplySession']).then(d => updateSessionUI(d.autoApplySession));
        }
      });
    });
  }

  btnStop.addEventListener('click', () => {
    btnStop.disabled = true;
    sessionBadge.textContent = 'Stopping...';
    chrome.runtime.sendMessage({ action: 'STOP_AUTO_APPLY' }, () => {
      sessionBadge.textContent = 'Ready';
      sessionBadge.className = 'status-badge status-idle';
      btnStart.style.display = 'inline-flex';
      btnStart.disabled = false;
      if (btnPause) {
        btnPause.style.display = 'inline-flex';
        btnPause.disabled = true;
      }
      btnResume.style.display = 'none';
    });
  });

  btnResume.addEventListener('click', () => {
    btnResume.disabled = true;
    sessionBadge.textContent = 'Resuming...';
    chrome.runtime.sendMessage({
      action: 'RESUME_AUTO_APPLY'
    }, (res) => {
      if (res && res.success) {
        btnResume.style.display = 'none';
        btnResume.disabled = false;
        btnStart.style.display = 'none';
        if (btnPause) {
          btnPause.style.display = 'inline-flex';
          btnPause.disabled = false;
        }
        sessionBadge.textContent = 'Running';
        sessionBadge.className = 'status-badge status-running';
      } else {
        btnResume.disabled = false;
        chrome.storage.local.get(['autoApplySession']).then(d => updateSessionUI(d.autoApplySession));
      }
    });
  });

  btnClearLogs.addEventListener('click', () => {
    chrome.storage.local.set({ sessionLogs: [] }, () => {
      consoleLogs.innerHTML = '<div class="log-entry log-info">[System] Logs cleared.</div>';
    });
  });

  // ===========================================================================
  // SAVE RULES & PROFILE
  // ===========================================================================
  async function saveRulesFromInputs() {
    const data = await chrome.storage.local.get(['userProfile', 'autoApplySession']);
    const prof = data.userProfile || userProfile || {};
    prof.autoApplierSettings = prof.autoApplierSettings || {};

    prof.autoApplierSettings.targetJobQuery = ruleQuery.value.trim();
    prof.autoApplierSettings.targetLocation = ruleLocation.value.trim();
    prof.autoApplierSettings.jobFreshness = ruleFreshness.value;
    prof.autoApplierSettings.userYearsExp = parseInt(ruleExp.value, 10) || 0;
    prof.autoApplierSettings.minMonthlySalary = parseInt(ruleSalary.value, 10) || 0;
    prof.autoApplierSettings.unlistedExpAction = ruleUnlistedExp.value;
    prof.autoApplierSettings.blacklistKeywords = ruleBlacklist.value.trim();
    prof.autoApplierSettings.blockedCompanies = ruleCompanyBlacklist.value.trim();
    prof.autoApplierSettings.strictLocation = ruleStrictLocation.checked;
    prof.autoApplierSettings.saveContactJobs = ruleSaveContact.checked;
    prof.autoApplierSettings.blockAiSpam = ruleBlockSpam.checked;
    prof.autoApplierSettings.matchTitleRelevance = ruleTitleRelevance.checked;
    prof.autoApplierSettings.scanRecommendedJobs = ruleRecommendedJobs ? ruleRecommendedJobs.checked : true;
    prof.autoApplierSettings.openManualTab = rulePauseUnanswered.checked;
    prof.autoApplierSettings.pauseOnUnansweredQuestions = false;
    prof.autoApplierSettings.stepDelayMs = parseInt(ruleDelay.value, 10) || 1200;
    prof.autoApplierSettings.maxJobsPerSession = parseInt(ruleMaxJobs.value, 10) || 25;

    prof.work = prof.work || {};
    prof.work.targetRole = prof.work.targetRole || {};
    prof.work.targetRole.targetResumeName = ruleTargetResume.value.trim();

    await chrome.storage.local.set({ userProfile: prof });
    if (data.autoApplySession && data.autoApplySession.isRunning) {
      chrome.runtime.sendMessage({
        action: 'UPDATE_SESSION_FIELDS',
        mergeSettings: prof.autoApplierSettings
      }).catch(() => {});
    }
    userProfile = prof;
    updateFilterWarningBanner();
  }

  btnSaveRules.addEventListener('click', async () => {
    await saveRulesFromInputs();
    btnSaveRules.textContent = '✅ Saved!';
    setTimeout(() => { btnSaveRules.textContent = '💾 Save Filter Rules'; }, 1500);
  });

  async function restoreRecommendedRules() {
    try {
      const res = await fetch(chrome.runtime.getURL('data/default_profile.json'));
      const def = res.ok ? await res.json() : null;
      const d = def?.autoApplierSettings || {};
      ruleQuery.value = d.targetJobQuery || 'Data Analyst, MIS Analyst, BI Analyst';
      ruleLocation.value = d.targetLocation || 'Bengaluru';
      ruleFreshness.value = String(d.jobFreshness || '1');
      ruleExp.value = d.userYearsExp ?? 1;
      ruleSalary.value = d.minMonthlySalary ?? 25000;
      ruleUnlistedExp.value = d.unlistedExpAction || 'apply';
      ruleBlacklist.value = d.blacklistKeywords || 'intern, unpaid, bpo, telecaller, tele caller, voice process, uk shift, us shift, faculty, teaching, night shift';
      ruleCompanyBlacklist.value = d.blockedCompanies || 'TeamLease, Quess Corp, Crossing Hurdles, Outlier, Remotasks, Adecco, Randstad, Clifyx';
      ruleStrictLocation.checked = true;
      ruleSaveContact.checked = true;
      ruleBlockSpam.checked = true;
      ruleTitleRelevance.checked = true;
      if (ruleRecommendedJobs) ruleRecommendedJobs.checked = true;
      rulePauseUnanswered.checked = true;
      ruleDelay.value = d.stepDelayMs || 1200;
      ruleMaxJobs.value = d.maxJobsPerSession || 25;
      await saveRulesFromInputs();
    } catch (err) {
      console.error('[Popup] Failed to restore defaults:', err);
    }
  }

  if (btnResetRules) {
    btnResetRules.addEventListener('click', async () => {
      await restoreRecommendedRules();
      btnResetRules.textContent = '✅ Restored!';
      setTimeout(() => { btnResetRules.textContent = '🔄 Reset Defaults'; }, 1500);
    });
  }

  if (btnFixFilters) {
    btnFixFilters.addEventListener('click', async () => {
      if (!ruleQuery.value.trim()) ruleQuery.value = 'Data Analyst, MIS Analyst, BI Analyst';
      if (!ruleLocation.value.trim()) ruleLocation.value = 'Bengaluru';
      ruleTitleRelevance.checked = true;
      ruleStrictLocation.checked = true;
      ruleBlockSpam.checked = true;
      await saveRulesFromInputs();
    });
  }

  [ruleQuery, ruleLocation, ruleTitleRelevance, ruleStrictLocation, ruleBlockSpam].forEach(el => {
    if (el) el.addEventListener('change', updateFilterWarningBanner);
  });

  btnSaveProfile.addEventListener('click', async () => {
    const data = await chrome.storage.local.get(['userProfile']);
    const prof = data.userProfile || userProfile || {};

    prof.personal = prof.personal || {};
    const fullName = profFullName.value.trim();
    prof.personal.fullName = fullName;
    if (fullName) {
      const parts = fullName.split(/\s+/);
      prof.personal.firstName = parts[0] || '';
      prof.personal.lastName = parts.slice(1).join(' ') || '';
    }
    prof.personal.phone = profPhone.value.trim();
    prof.personal.email = profEmail.value.trim();
    prof.personal.city = profCity.value.trim();

    prof.work = prof.work || {};
    prof.work.currentRole = prof.work.currentRole || {};
    prof.work.currentRole.jobTitle = profCurrTitle.value.trim();
    prof.work.currentRole.company = profCurrCompany.value.trim();
    const parsedProfExp = parseInt(profYearsExp.value, 10);
    prof.work.currentRole.yearsExperience = Number.isNaN(parsedProfExp) ? 0 : parsedProfExp;
    prof.work.currentRole.currentSalary = profCurrCtc.value.trim();

    prof.work.targetRole = prof.work.targetRole || {};
    prof.work.targetRole.noticePeriod = profNotice.value.trim();
    prof.work.targetRole.expectedSalary = profExpectedCtc.value.trim();

    await chrome.storage.local.set({ userProfile: prof });
    userProfile = prof;
    btnSaveProfile.textContent = '✅ Saved!';
    setTimeout(() => { btnSaveProfile.textContent = '💾 Save Profile Details'; }, 1500);
  });

  // ===========================================================================
  // SCREENING Q&A BANK CRUD
  // ===========================================================================
  function renderQAList() {
    const screening = userProfile?.screening || [];
    if (screening.length === 0) {
      qaListContainer.innerHTML = '<div class="empty-state">No screening questions saved yet.</div>';
      return;
    }

    qaListContainer.innerHTML = screening.map((item, idx) => `
      <div class="qa-item">
        <div>
          <div class="qa-keys">${escapeHtml(item.keywords)}</div>
          <div class="qa-ans">➔ ${escapeHtml(item.answer)}</div>
        </div>
        <div class="qa-actions">
          <button class="btn btn-small btn-secondary btn-edit-qa" data-idx="${idx}">✏️</button>
          <button class="btn btn-small btn-danger btn-del-qa" data-idx="${idx}">🗑️</button>
        </div>
      </div>
    `).join('');

    qaListContainer.querySelectorAll('.btn-edit-qa').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.dataset.idx, 10);
        openEditQa(idx);
      });
    });

    qaListContainer.querySelectorAll('.btn-del-qa').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const idx = parseInt(e.currentTarget.dataset.idx, 10);
        userProfile.screening.splice(idx, 1);
        await chrome.storage.local.set({ userProfile });
        renderQAList();
      });
    });
  }

  btnOpenAddQa.addEventListener('click', () => {
    qaFormContainer.style.display = 'block';
    qaFormTitle.textContent = 'Add Screening Rule';
    qaEditIndex.value = '-1';
    qaInputKeywords.value = '';
    qaInputAnswer.value = '';
    qaInputKeywords.focus();
  });

  function openEditQa(idx) {
    const item = userProfile?.screening[idx];
    if (!item) return;
    qaFormContainer.style.display = 'block';
    qaFormTitle.textContent = 'Edit Screening Rule';
    qaEditIndex.value = String(idx);
    qaInputKeywords.value = item.keywords || '';
    qaInputAnswer.value = item.answer || '';
    qaInputKeywords.focus();
  }

  btnCancelQa.addEventListener('click', () => {
    qaFormContainer.style.display = 'none';
  });

  btnSaveQa.addEventListener('click', async () => {
    const keys = qaInputKeywords.value.trim();
    const ans = qaInputAnswer.value.trim();
    if (!keys || !ans) {
      alert('Please enter both question keywords and an answer.');
      return;
    }

    userProfile.screening = userProfile.screening || [];
    const editIdx = parseInt(qaEditIndex.value, 10);

    if (editIdx >= 0 && editIdx < userProfile.screening.length) {
      userProfile.screening[editIdx] = { keywords: keys, answer: ans };
    } else {
      userProfile.screening.push({ keywords: keys, answer: ans });
    }

    await chrome.storage.local.set({ userProfile });
    qaFormContainer.style.display = 'none';
    renderQAList();
  });

  // ===========================================================================
  // SAVED & APPLIED JOBS (WITH RECRUITER CONTACT BADGES & LINKS)
  // ===========================================================================
  viewSavedBtn.addEventListener('click', () => {
    viewSavedBtn.classList.add('active');
    viewAppliedBtn.classList.remove('active');
    savedSubview.classList.add('active');
    appliedSubview.classList.remove('active');
    renderJobs();
  });

  viewAppliedBtn.addEventListener('click', () => {
    viewAppliedBtn.classList.add('active');
    viewSavedBtn.classList.remove('active');
    appliedSubview.classList.add('active');
    savedSubview.classList.remove('active');
    renderJobs();
  });

  filterContactOnlyBtn.addEventListener('click', () => {
    filterContactOnly = !filterContactOnly;
    filterContactOnlyBtn.classList.toggle('active', filterContactOnly);
    renderJobs();
  });

  savedSearchInput.addEventListener('input', () => renderJobs());
  appliedSearchInput.addEventListener('input', () => renderJobs());

  async function renderJobs() {
    const data = await chrome.storage.local.get(['savedJobs', 'appliedJobs']);
    let saved = data.savedJobs || [];
    let applied = data.appliedJobs || [];

    savedTabCount.textContent = saved.length;
    savedCountBadge.textContent = saved.length;
    appliedTabCount.textContent = applied.length;

    // Filter Saved Jobs (preserve original array index so filtered deletes remove the exact item)
    const savedQuery = (savedSearchInput.value || '').toLowerCase().trim();
    let filteredSaved = saved
      .map((j, origIdx) => ({ job: j, origIdx }))
      .filter(({ job: j }) => {
        const matchText = `${j.title} ${j.company} ${j.location} ${j.reason || ''} ${j.contactInfo?.summary || ''}`.toLowerCase();
        const textMatches = !savedQuery || matchText.includes(savedQuery);
        const contactMatches = !filterContactOnly || Boolean(j.contactInfo?.hasContact);
        return textMatches && contactMatches;
      });

    if (filteredSaved.length === 0) {
      savedJobsContainer.innerHTML = '<div class="empty-state">No matching saved jobs found.</div>';
    } else {
      savedJobsContainer.innerHTML = filteredSaved.map(({ job, origIdx }) => renderJobCard(job, origIdx, 'saved')).join('');
    }

    // Filter Applied Jobs (preserve original array index)
    const appliedQuery = (appliedSearchInput.value || '').toLowerCase().trim();
    let filteredApplied = applied
      .map((j, origIdx) => ({ job: j, origIdx }))
      .filter(({ job: j }) => {
        const matchText = `${j.title} ${j.company} ${j.location} ${j.salary || ''} ${j.appliedVia || ''} ${j.appliedAt || ''}`.toLowerCase();
        return !appliedQuery || matchText.includes(appliedQuery);
      });

    if (filteredApplied.length === 0) {
      appliedJobsContainer.innerHTML = '<div class="empty-state">No matching applied jobs found.</div>';
    } else {
      appliedJobsContainer.innerHTML = filteredApplied.map(({ job, origIdx }) => renderJobCard(job, origIdx, 'applied')).join('');
    }

    // Attach individual delete handlers (re-read live storage so concurrent crawler saves are never clobbered)
    document.querySelectorAll('.btn-del-job').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const type = e.currentTarget.dataset.type;
        const jobId = e.currentTarget.dataset.jobId || '';
        const jobUrl = e.currentTarget.dataset.jobUrl || '';
        const index = parseInt(e.currentTarget.dataset.idx, 10);
        const key = type === 'saved' ? 'savedJobs' : 'appliedJobs';
        const latest = await chrome.storage.local.get([key]);
        const arr = latest[key] || [];
        let removeIdx = -1;
        if (jobId || jobUrl) {
          removeIdx = arr.findIndex(j =>
            (jobId && j.id && String(j.id) === String(jobId)) ||
            (jobUrl && String(j.url || '') === jobUrl)
          );
        }
        if (removeIdx === -1 && !Number.isNaN(index) && index >= 0 && index < arr.length) {
          removeIdx = index;
        }
        if (removeIdx !== -1) {
          arr.splice(removeIdx, 1);
          await chrome.storage.local.set({ [key]: arr });
        }
        renderJobs();
      });
    });
  }

  function renderJobCard(job, idx, type) {
    const isSaved = type === 'saved';
    let statusBadge = '';
    if (isSaved) {
      statusBadge = job.reason
        ? `<span class="job-badge ${job.reason.includes('Incomplete') ? 'badge-incomplete' : 'badge-reason'}">${escapeHtml(job.reason)}</span>`
        : '';
    } else {
      const viaLabel = job.appliedVia ? ` · ${escapeHtml(job.appliedVia)}` : '';
      statusBadge = `<span class="job-badge badge-applied">✅ Applied${viaLabel}</span>`;
    }

    // Contact Box
    let contactHtml = '';
    if (job.contactInfo && job.contactInfo.hasContact) {
      const phoneBtn = job.contactInfo.primaryPhone
        ? `<a href="tel:${job.contactInfo.primaryPhone}" class="contact-btn" title="Click to call recruiter">📞 +91 ${escapeHtml(job.contactInfo.primaryPhone)}</a>`
        : '';
      const emailBtn = job.contactInfo.primaryEmail
        ? `<a href="mailto:${job.contactInfo.primaryEmail}" class="contact-btn" title="Click to email recruiter">✉️ ${escapeHtml(job.contactInfo.primaryEmail)}</a>`
        : '';
      const gmailTag = job.contactInfo.isGmail ? '<span class="gmail-tag">Gmail</span>' : '';

      contactHtml = `
        <div class="contact-box">
          <span class="contact-info-text">
            <span>📞 Recruiter Contact:</span>
            ${gmailTag}
          </span>
          <div class="contact-actions">
            ${phoneBtn}
            ${emailBtn}
          </div>
        </div>
      `;
    }

    return `
      <div class="job-card-item">
        <div class="job-card-header">
          <a href="${escapeHtml(safeHttpUrl(job.url))}" target="_blank" class="job-card-title">${escapeHtml(job.title || 'Untitled Role')}</a>
          <button class="btn-del-job text-btn" data-type="${type}" data-idx="${idx}" data-job-id="${escapeHtml(job.id || '')}" data-job-url="${escapeHtml(job.url || '')}" title="Delete listing">🗑️</button>
        </div>
        <div class="job-card-company">${escapeHtml(job.company || 'Company')}</div>
        <div class="job-card-meta">
          <span>📍 ${escapeHtml(job.location || 'India')}</span>
          ${job.salary ? `<span>💰 ${escapeHtml(job.salary)}</span>` : ''}
          <span>🕒 ${escapeHtml(isSaved ? (job.savedAt || '') : (job.appliedAt ? `Applied: ${job.appliedAt}` : ''))}</span>
          ${statusBadge}
        </div>
        ${contactHtml}
      </div>
    `;
  }

  // Export CSV
  btnExportSaved.addEventListener('click', async () => {
    const data = await chrome.storage.local.get(['savedJobs']);
    exportJobsToCSV(data.savedJobs || [], 'naukri_saved_jobs.csv');
  });

  btnExportApplied.addEventListener('click', async () => {
    const data = await chrome.storage.local.get(['appliedJobs']);
    exportJobsToCSV(data.appliedJobs || [], 'naukri_applied_jobs.csv');
  });

  btnClearSaved.addEventListener('click', async () => {
    if (confirm('Clear all saved jobs?')) {
      await chrome.storage.local.set({ savedJobs: [] });
      renderJobs();
    }
  });

  btnClearApplied.addEventListener('click', async () => {
    if (confirm('Clear all applied jobs records?')) {
      await chrome.storage.local.set({ appliedJobs: [] });
      renderJobs();
    }
  });

  function exportJobsToCSV(jobs, filename) {
    if (!jobs || jobs.length === 0) {
      alert('No jobs to export.');
      return;
    }

    const headers = ['Title', 'Company', 'Location', 'Salary', 'Date', 'URL', 'Reason', 'Recruiter Phone', 'Recruiter Email'];
    const rows = jobs.map(j => [
      csvCell(j.title || ''),
      csvCell(j.company || ''),
      csvCell(j.location || ''),
      csvCell(j.salary || ''),
      csvCell(j.appliedAt || j.savedAt || ''),
      csvCell(j.url || ''),
      csvCell(j.reason || ''),
      csvCell(j.contactInfo?.primaryPhone ? '+91 ' + j.contactInfo.primaryPhone : ''),
      csvCell(j.contactInfo?.primaryEmail || '')
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ===========================================================================
  // ANALYTICS & SCROLLABLE DROPOFF BREAKDOWN
  // ===========================================================================
  const DROPOFF_CATEGORIES = [
    { key: 'experience', label: '🎓 Experience Exceeded', class: 'fill-exp' },
    { key: 'salary', label: '💰 Salary Floor Unmet', class: 'fill-salary' },
    { key: 'blacklist', label: '🚫 Blacklist Keyword', class: 'fill-blacklist' },
    { key: 'location', label: '📍 Outside Target City', class: 'fill-loc' },
    { key: 'company', label: '🏢 Blocked Company', class: 'fill-company' },
    { key: 'ai_spam', label: '🛡️ AI Gig / Annotation Spam', class: 'fill-spam' },
    { key: 'title_relevance', label: '🎯 Title Relevance Filter', class: 'fill-relevance' },
    { key: 'freshness', label: '📅 Stale / Post Age Exceeded', class: 'fill-other' },
    { key: 'already_applied', label: '📋 Already Applied', class: 'fill-other' },
    { key: 'already_saved', label: '💾 Already in Saved Jobs', class: 'fill-other' },
    { key: 'easy_apply', label: '⚡ External Site', class: 'fill-easy' },
    { key: 'unrecognized', label: '❓ Unrecognized / Expired', class: 'fill-other' }
  ];

  periodBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      periodBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentLogsPeriod = btn.dataset.period;
      renderAnalytics(currentLogsPeriod);
    });
  });

  async function renderAnalytics(period = 'daily') {
    const data = await chrome.storage.local.get(['autoApplySession', 'analyticsHistory']);
    const history = data.analyticsHistory || {};
    const session = data.autoApplySession || {};

    let totalScanned = 0;
    let totalApplied = 0;
    let totalSaved = 0;
    let totalSkipped = 0;
    let totalSessions = 0;
    let skipReasons = {};

    const now = new Date();
    const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const isMatchDate = (dateKey) => {
      if (period === 'all') return true;
      const parts = String(dateKey).split('-').map(Number);
      if (parts.length !== 3 || parts.some(Number.isNaN)) return false;
      const targetDate = new Date(parts[0], parts[1] - 1, parts[2]);

      const diffDays = Math.round((todayLocal - targetDate) / (1000 * 60 * 60 * 24));
      if (period === 'daily') return diffDays === 0;
      if (period === 'weekly') return diffDays >= 0 && diffDays < 7;
      if (period === 'monthly') return diffDays >= 0 && diffDays < 30;
      return true;
    };

    Object.keys(history).forEach(dateKey => {
      if (isMatchDate(dateKey)) {
        const rec = history[dateKey];
        totalScanned += rec.scanned || 0;
        totalApplied += rec.applied || 0;
        totalSaved += rec.saved || 0;
        totalSkipped += rec.skipped || 0;
        totalSessions += rec.sessions || 1;

        if (rec.skipReasons) {
          Object.keys(rec.skipReasons).forEach(k => {
            skipReasons[k] = (skipReasons[k] || 0) + rec.skipReasons[k];
          });
        }
      }
    });

    // Only fall back to active session stats for All-Time when analyticsHistory has never been populated
    if (period === 'all' && Object.keys(history).length === 0 && totalScanned === 0 && session.stats) {
      totalScanned = session.stats.scanned || 0;
      totalApplied = session.stats.applied || 0;
      totalSaved = session.stats.saved || 0;
      totalSkipped = session.stats.skipped || 0;
      totalSessions = 1;
      skipReasons = session.skipReasons || {};
    }

    // Strict accounting check
    totalScanned = totalApplied + totalSaved + totalSkipped;

    logsPeriodLabel.textContent = period === 'daily' ? "Today's Summary" :
                                 period === 'weekly' ? 'Last 7 Days' :
                                 period === 'monthly' ? 'Last 30 Days' : 'All-Time Totals';
    logsSessionsCount.textContent = `${totalSessions} Session${totalSessions === 1 ? '' : 's'}`;

    logsMetricScanned.textContent = totalScanned;
    logsMetricApplied.textContent = totalApplied;
    logsMetricSaved.textContent = totalSaved;
    logsMetricSkipped.textContent = totalSkipped;

    const convPct = totalScanned > 0 ? Math.round((totalApplied / totalScanned) * 100) : 0;
    logsProgressText.textContent = `${convPct}%`;
    logsProgressBarFill.style.width = `${convPct}%`;

    // Render Dropoff Bars
    if (totalSkipped === 0) {
      logsBreakdownContainer.innerHTML = '<div class="empty-state" style="padding: 12px 0;">No jobs skipped yet in this timeframe.</div>';
    } else {
      logsBreakdownContainer.innerHTML = DROPOFF_CATEGORIES.map(cat => {
        const count = skipReasons[cat.key] || 0;
        if (count === 0) return '';
        const pct = Math.round((count / totalSkipped) * 100);
        return `
          <div class="dropoff-item">
            <div class="dropoff-row-header">
              <span>${cat.label}</span>
              <span>${count} (${pct}%)</span>
            </div>
            <div class="dropoff-bar-bg">
              <div class="dropoff-bar-fill ${cat.class}" style="width: ${pct}%;"></div>
            </div>
          </div>
        `;
      }).filter(Boolean).join('');
    }

    await renderLogsTabHistory();
  }

  async function renderLogsTabHistory() {
    if (!logsAppliedContainer && !logsActivityContainer) return;
    const data = await chrome.storage.local.get(['appliedJobs', 'sessionLogs']);
    const applied = data.appliedJobs || [];
    const logs = data.sessionLogs || [];

    if (logsAppliedCount) logsAppliedCount.textContent = applied.length;

    if (logsAppliedContainer) {
      if (applied.length === 0) {
        logsAppliedContainer.innerHTML = '<div class="empty-state" style="padding: 12px 0;">No applied jobs recorded yet.</div>';
      } else {
        logsAppliedContainer.innerHTML = applied.map(j => `
          <div class="logs-applied-row">
            <div class="logs-applied-row-top">
              <a href="${escapeHtml(safeHttpUrl(j.url))}" target="_blank" class="logs-applied-title">${escapeHtml(j.title || 'Untitled Role')}</a>
              <span class="job-badge badge-applied">✅ Applied${j.appliedVia ? ` · ${escapeHtml(j.appliedVia)}` : ''}</span>
            </div>
            <div class="logs-applied-sub">
              <span>🏢 ${escapeHtml(j.company || 'Company')}</span>
              <span>📍 ${escapeHtml(j.location || 'India')}</span>
              ${j.salary ? `<span>💰 ${escapeHtml(j.salary)}</span>` : ''}
              ${j.appliedAt ? `<span>🕒 ${escapeHtml(j.appliedAt)}</span>` : ''}
            </div>
          </div>
        `).join('');
      }
    }

    if (logsActivityContainer) {
      logsActivityContainer.innerHTML = buildLogsHtml(logs);
      logsActivityContainer.scrollTop = logsActivityContainer.scrollHeight;
    }
  }

  btnExportLogs.addEventListener('click', async () => {
    const data = await chrome.storage.local.get(['analyticsHistory']);
    const history = data.analyticsHistory || {};
    const rows = Object.values(history).map(h => [
      h.date, h.scanned, h.applied, h.saved, h.skipped, h.sessions || 1
    ]);
    const headers = ['Date', 'Scanned', 'Applied', 'Saved', 'Skipped', 'Sessions'];
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'naukri_analytics.csv';
    a.click();
    URL.revokeObjectURL(url);
  });

  btnClearHistory.addEventListener('click', async () => {
    if (confirm('Clear all historical analytics?')) {
      chrome.runtime.sendMessage({ action: 'CLEAR_ANALYTICS_HISTORY' }, () => {
        renderAnalytics(currentLogsPeriod);
      });
    }
  });

  // ===========================================================================
  // REAL-TIME RUNTIME MESSAGE LISTENER
  // ===========================================================================
  chrome.runtime.onMessage.addListener((request) => {
    if (request.action === 'STATS_UPDATED') {
      const stats = request.stats;
      metricScanned.textContent = stats.scanned || 0;
      metricApplied.textContent = stats.applied || 0;
      metricSaved.textContent = stats.saved || 0;
      metricSkipped.textContent = stats.skipped || 0;

      const maxJobs = request.maxJobs || parseInt(ruleMaxJobs.value, 10) || 25;
      progressText.textContent = `${stats.applied || 0} / ${maxJobs} Jobs`;
      const pct = Math.min(100, Math.round(((stats.applied || 0) / maxJobs) * 100));
      progressBarFill.style.width = `${pct}%`;

      chrome.storage.local.get(['appliedJobs']).then(d => renderDashboardRecentApplied(d.appliedJobs || []));
      renderJobs();
      renderLogsTabHistory();
    }

    if (request.action === 'APPLIED_JOB_RECORDED') {
      chrome.storage.local.get(['appliedJobs']).then(d => renderDashboardRecentApplied(d.appliedJobs || []));
      renderJobs();
      renderLogsTabHistory();
    }

    if (request.action === 'NEW_LOG') {
      appendSingleLog(request.log);
    }

    if (request.action === 'SESSION_STOPPED' || request.action === 'SESSION_COMPLETED') {
      sessionBadge.textContent = request.action === 'SESSION_COMPLETED' ? 'Completed' : 'Ready';
      sessionBadge.className = 'status-badge status-idle';
      btnStart.style.display = 'inline-flex';
      btnStart.disabled = false;
      if (btnPause) {
        btnPause.style.display = 'inline-flex';
        btnPause.disabled = true;
      }
      btnStop.disabled = true;
      btnResume.style.display = 'none';
    }

    if (request.action === 'SESSION_PAUSED') {
      sessionBadge.textContent = 'Paused';
      sessionBadge.className = 'status-badge status-paused';
      btnStart.style.display = 'none';
      btnStart.disabled = true;
      if (btnPause) btnPause.style.display = 'none';
      btnResume.style.display = 'inline-flex';
      btnResume.disabled = false;
      btnStop.disabled = false;
    }

    if (request.action === 'NOTIFY_CAPTCHA') {
      sessionBadge.textContent = 'Verification';
      sessionBadge.className = 'status-badge status-paused';
      btnStart.style.display = 'none';
      if (btnPause) btnPause.style.display = 'none';
      btnResume.style.display = 'inline-flex';
      btnResume.disabled = false;
    }

    if (request.action === 'SESSION_RESUMED') {
      sessionBadge.textContent = 'Running';
      sessionBadge.className = 'status-badge status-running';
      btnStart.style.display = 'none';
      btnStart.disabled = true;
      if (btnPause) {
        btnPause.style.display = 'inline-flex';
        btnPause.disabled = false;
      }
      btnStop.disabled = false;
      btnResume.style.display = 'none';
    }

    if (request.action === 'ANALYTICS_UPDATED') {
      renderAnalytics(currentLogsPeriod);
    }
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.userProfile?.newValue) {
        userProfile = changes.userProfile.newValue;
        if (document.getElementById('tab-profile')?.classList.contains('active')) {
          renderQAList();
        }
      }
      if (changes.autoApplySession?.newValue) {
        updateSessionUI(changes.autoApplySession.newValue);
      }
      if (changes.appliedJobs) {
        renderDashboardRecentApplied(changes.appliedJobs.newValue || []);
        renderJobs();
        renderLogsTabHistory();
      }
      if (changes.savedJobs) {
        renderJobs();
      }
      if (changes.sessionLogs) {
        renderLogs(changes.sessionLogs.newValue || []);
      }
      if (changes.analyticsHistory) {
        renderAnalytics(currentLogsPeriod);
      }
    });
  }

  // Theme Toggle
  themeToggleBtn.addEventListener('click', () => {
    const isLight = document.body.getAttribute('data-theme') === 'light';
    if (isLight) {
      document.body.removeAttribute('data-theme');
      themeToggleBtn.textContent = '🌙';
      chrome.storage.local.set({ theme: 'dark' });
    } else {
      document.body.setAttribute('data-theme', 'light');
      themeToggleBtn.textContent = '☀️';
      chrome.storage.local.set({ theme: 'light' });
    }
  });

  await loadInitialData();
});
