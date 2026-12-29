/**
 * Naukri Automated Job Application - Form Filler Wizard
 * Autonomous multi-step form wizard for Naukri.com apply drawers,
 * chatbot screening modals, resume selection, auto-learning, and submit detection.
 */

(function () {
  const CONTAINER_SELECTORS = [
    '.chatbot_Drawer',
    '.chatbot_DrawerContentWrapper',
    '#custom-resume',
    '[id*="apply-drawer"]',
    '[id*="apply_drawer"]',
    '.naukri-drawer',
    '.drawer-wrapper',
    '.apply-drawer',
    '.chatbot-container',
    '.modal-container',
    'div[class*="drawer-wrapper"]',
    'div[class*="apply-drawer"]',
    'div[class*="applyDrawer"]',
    'div[class*="drawer_"]',
    'div[class*="drawer"]',
    'section[class*="drawer"]',
    'aside[class*="drawer"]',
    'div[class*="modal"]',
    '#chatbot-container',
    '[id*="chatbot"]',
    'div[class*="chatbot"]',
    'div[class*="chat-"]',
    '[id*="custom-resume"]',
    'div.apply-message',
    'div.tuple-apply',
    'div[role="dialog"]',
    '[aria-modal="true"]',
    'form[name*="apply"]',
    'form[id*="apply"]'
  ];

  const EXCLUDED_SELECTORS = [
    'form[name="searchForm"]',
    '.nMainNavbar',
    '.search-box',
    '#qsb-keys-sug',
    'header',
    'nav',
    'footer',
    '#job_header',
    '.styles_job-header-container___0wLZ',
    '[class*="job-header"]',
    '[class*="apply-button-container"]',
    '.styles_jhc__apply-button-container__5Bqnb',
    '.styles_job-desc-container__txpYf',
    '[class*="job-desc"]',
    '#filter-freshness-menu',
    '[class*="filterOptns"]',
    '#naukri-auto-applier-pill',
    '#naukri-standalone-auto-apply-btn',
    '#login-modal',
    'div[class*="auth-modal"]',
    'div[class*="login-container"]',
    '#feedback-form'
  ];

  const STOPWORDS = new Set([
    'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
    'have', 'having', 'your', 'with', 'from', 'this', 'that', 'these', 'those',
    'please', 'enter', 'select', 'provide', 'type', 'message', 'here', 'many',
    'years', 'year', 'experience', 'about', 'some', 'any'
  ]);

  const IGNORED_CHOICE_BUTTON_TEXTS = new Set([
    'apply', 'apply now', 'submit', 'submit application', 'continue', 'next',
    'save', 'send', 'cancel', 'skip', 'close', 'back', 'previous', 'edit',
    'change', 'upload', 'upload resume', 'change resume', 'clear', 'save job', 'saved'
  ]);

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) {
        return false;
      }
    } catch (_) {}
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (el.offsetWidth > 0 || el.offsetHeight > 0) return true;
    return Boolean(rect && (rect.width > 0 || rect.height > 0));
  }

  function isContainerVisible(el) {
    if (!isElementVisible(el)) return false;
    if (el.classList?.contains('chatbot_leftHide') || el.classList?.contains('chatbot_Hidden')) {
      return false;
    }
    if (el.id === 'chatbot-container') {
      const innerDrawer = el.querySelector('.chatbot_Drawer');
      if (innerDrawer && !isElementVisible(innerDrawer)) return false;
      if (innerDrawer && (innerDrawer.classList?.contains('chatbot_leftHide') || innerDrawer.classList?.contains('chatbot_Hidden'))) {
        return false;
      }
    }
    if (el.classList?.contains('naukri-drawer') && document.querySelector('.naukri-drawer.open') && !el.classList.contains('open')) {
      return false;
    }
    try {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0 && window.innerWidth > 0 && window.innerHeight > 0) {
        if (rect.right <= 0 || rect.left >= window.innerWidth || rect.bottom <= 0 || rect.top >= window.innerHeight) {
          return false;
        }
      }
    } catch (_) {}
    return true;
  }

  function isChoiceSelected(el) {
    if (!el) return false;
    const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
    const input = el.tagName === 'INPUT' ? el : el.querySelector?.('input[type="checkbox"], input[type="radio"]');
    return Boolean(
      (input && input.checked) ||
      el.classList?.contains('selected') ||
      el.classList?.contains('active') ||
      cls.includes('selected') ||
      cls.includes('checked') ||
      el.getAttribute?.('aria-checked') === 'true' ||
      el.getAttribute?.('aria-selected') === 'true' ||
      el.querySelector?.('.styles_checked, [class*="checked" i], [class*="selected" i]')
    );
  }

  function autoSaveLearnedQA(qText, answer, profileArg) {
    if (!qText || answer === undefined || answer === null) return;
    const ansStr = String(answer).trim();
    if (!ansStr || ansStr.length > 150) return;

    const cleanQ = qText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleanQ.length < 6) return;

    // Never pollute screening bank with generic PII or button labels
    const ignoredQ = ['full name', 'first name', 'last name', 'email', 'phone', 'mobile', 'candidate name'];
    if (ignoredQ.some(p => cleanQ === p || cleanQ.startsWith(p + ' '))) return;

    const saveToProfile = (profile) => {
      profile.screening = profile.screening || [];

      // Check properly against split comma-separated keywords & NaukriMatcher
      if (window.NaukriMatcher?.findScreeningAnswer) {
        const existingMatch = window.NaukriMatcher.findScreeningAnswer(cleanQ, profile.screening);
        if (existingMatch && existingMatch.confidence >= 0.90) {
          return;
        }
      }

      const alreadyExists = profile.screening.some(item => {
        if (!item.keywords) return false;
        const keys = item.keywords.toLowerCase().split(/[,/|]/).map(k => k.replace(/[^a-z0-9\s]/g, ' ').trim()).filter(Boolean);
        return keys.some(k => k === cleanQ || (k.length >= 4 && cleanQ.includes(k)) || (cleanQ.length >= 4 && k.includes(cleanQ)));
      });

      if (!alreadyExists) {
        const keywords = cleanQ.split(' ').filter(w => w.length > 3 && !STOPWORDS.has(w)).slice(0, 4).join(', ');
        if (keywords && keywords.length >= 4) {
          profile.screening.push({ keywords, answer: ansStr });
          try {
            chrome.storage.local.set({ userProfile: profile });
            console.log(`[FormFiller Auto-Learn] Dynamically Saved: "${keywords}" -> "${ansStr}"`);
          } catch (_) {}
        }
      }
    };

    if (profileArg) {
      saveToProfile(profileArg);
    } else {
      try {
        chrome.storage.local.get(['userProfile'], (res) => {
          if (res?.userProfile) saveToProfile(res.userProfile);
        });
      } catch (_) {}
    }
  }

  // Helper to simulate human click events for React state (single click only to prevent toggle double-fires)
  function triggerHumanClick(el) {
    if (!el) return;
    try {
      el.focus();
    } catch (_) {}
    try {
      ['pointerdown', 'mousedown', 'mouseup'].forEach(type => {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, buttons: 1, view: window }));
      });
    } catch (_) {}
    try {
      el.click();
    } catch (_) {}
  }

  // Get active application drawer, modal, or chatbot questionnaire
  function getActiveContainer(doc = document) {
    // 1. Search known container selectors, prioritizing ones that contain form controls or bot messages
    for (const sel of CONTAINER_SELECTORS) {
      const candidates = doc.querySelectorAll(sel);
      for (const el of candidates) {
        if (!isContainerVisible(el)) continue;
        if (EXCLUDED_SELECTORS.some(exc => el.closest(exc))) continue;
        if (el.querySelectorAll('input:not([type="hidden"]), textarea, select, [role="checkbox"], [role="radio"], [class*="bubble" i], [class*="bot-msg" i], [class*="botMsg" i], [class*="bot" i], [class*="question" i], [class*="option" i], [class*="chip" i]').length > 0) {
          return el;
        }
      }
    }

    // 2. Dynamic Discovery: Visible dialog/modal overlays with form controls (strictly excluding page sections)
    const overlays = Array.from(doc.querySelectorAll('div[role="dialog"], [aria-modal="true"]'))
      .filter(el => {
        if (!isContainerVisible(el)) return false;
        if (EXCLUDED_SELECTORS.some(exc => el.closest(exc))) return false;
        const count = el.querySelectorAll('input, textarea, select, [role="radio"], [role="checkbox"], [class*="chip"], [class*="option" i]').length;
        return count > 0;
      });

    if (overlays.length > 0) {
      return overlays[overlays.length - 1];
    }

    // Dedicated apply route (e.g. naukri.com/apply-...)
    if (window.location.pathname.startsWith('/apply') || window.location.href.includes('/apply-job')) {
      return doc.body;
    }

    // Question container detection fallback
    const anyQuestions = doc.querySelectorAll(
      '.question-container, div[class*="Question"], div[class*="question"], [role="radiogroup"], div[class*="bot-message"], div[class*="botMsg"], div[class*="chat-message"]'
    );
    for (const q of anyQuestions) {
      if (isContainerVisible(q) && !EXCLUDED_SELECTORS.some(exc => q.closest(exc))) {
        return q.closest('form, div[id*="container"], div[class*="drawer" i], div[class*="modal" i], div[class*="chat" i]') || q.parentElement || doc.body;
      }
    }

    return null;
  }

  // Set React input/textarea/contenteditable value safely
  function setReactInputValue(el, value) {
    if (!el || value === undefined || value === null) return false;
    if (el.disabled) return false;

    const valStr = String(value);

    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') {
      if ((el.textContent || '').trim() === valStr.trim()) return false;
      el.focus();
      el.textContent = valStr;
      el.dispatchEvent(new Event('beforeinput', { bubbles: true }));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.classList.add('naukri-auto-filled');
      return true;
    }

    if (el.value === valStr) return false;

    const isTextArea = (el.tagName || '').toLowerCase() === 'textarea';
    const proto = isTextArea ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

    if (setter) {
      setter.call(el, valStr);
    } else {
      el.value = valStr;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));

    el.classList.add('naukri-auto-filled');
    return true;
  }

  function isMeaningfulLabelText(txt) {
    const clean = (txt || '').replace(/[\*\:\?]/g, '').trim();
    return clean.length >= 2 && !/^(required|mandatory|optional|q\d+)$/i.test(clean);
  }

  // Extract clean question/field label text
  function getFieldLabelText(el) {
    if (!el) return '';
    const labels = [];

    // 1. Explicit label[for]
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl && isMeaningfulLabelText(lbl.textContent)) labels.push(lbl.textContent);
      } catch (_) {}
    }

    // 2. Parent label (only if it's not just wrapping a radio option text when querying question)
    const parentLabel = el.closest('label');
    if (parentLabel && el.type !== 'radio' && el.type !== 'checkbox' && isMeaningfulLabelText(parentLabel.textContent)) {
      labels.push(parentLabel.textContent);
    }

    // 3. Parent question container header
    const group = el.closest(
      '.question-container, .form-group, .input-field, fieldset, [role="radiogroup"], [class*="question" i], [class*="field" i], [class*="form-row" i], [class*="chat-msg" i], [class*="bot-msg" i]'
    ) || el.parentElement?.parentElement;

    if (group) {
      const headers = Array.from(group.querySelectorAll('legend, h1, h2, h3, h4, h5, h6, label, [class*="title" i], [class*="label" i], [class*="header" i], [class*="question" i], p'));
      for (const h of headers) {
        if (h.contains(el)) continue;
        if (el.type === 'radio' || el.type === 'checkbox') {
          if (h.tagName === 'LABEL' && h.querySelector('input[type="radio"], input[type="checkbox"]')) continue;
        }
        if (isMeaningfulLabelText(h.textContent)) {
          labels.push(h.textContent);
          break;
        }
      }
    }

    // 4. Immediate preceding sibling label
    const prev = el.previousElementSibling;
    if (prev && isMeaningfulLabelText(prev.textContent) && prev.textContent.length < 180) {
      labels.push(prev.textContent);
    }

    // 5. Descriptive attributes
    const attrs = [
      el.getAttribute('aria-label'),
      el.getAttribute('placeholder'),
      el.getAttribute('title'),
      el.name,
      el.id
    ];
    attrs.forEach(a => {
      if (a && isMeaningfulLabelText(a)) labels.push(a);
    });

    return Array.from(new Set(labels.map(l => l.toLowerCase().replace(/\s+/g, ' ').trim()))).join(' ').trim();
  }

  // Handle Radio Button Groups & Chip/Pill Selections (Locations, Yes/No, Relocation, Screening Q&A)
  function handleRadioGroups(container, profile) {
    if (!container || !profile) return 0;
    let filled = 0;

    const groups = container.querySelectorAll(
      'fieldset, [role="radiogroup"], .question-container, div[class*="Question"], div[class*="question"], div[class*="radio-group"], div[class*="chip-group"], div[class*="chips"], div[class*="options"]'
    );

    groups.forEach(grp => {
      if (!isElementVisible(grp)) return;
      const header = grp.querySelector('legend, h1, h2, h3, h4, h5, [class*="title" i], [class*="header" i], [class*="question" i], p') || grp;
      const qText = (header.textContent || '').toLowerCase().trim();

      const choices = extractChoicesFromScope(grp);
      if (choices.length === 0 || choices.some(c => c.isChecked)) return;

      const bestChoice = evaluateBestChoice(qText, choices, profile);
      if (bestChoice && selectChoiceOption(bestChoice)) {
        filled++;
      }
    });

    return filled;
  }

  // Helper to evaluate and select the best multiple-choice option for candidate
  function evaluateBestChoice(qText, choices, profile) {
    const qLower = (qText || '').toLowerCase();

    function matchNumericOrQualitative(numVal) {
      // 1a. Numeric range match (e.g. "3-5 years", "3+ years", "0-1 year")
      for (const c of choices) {
        const rangeMatch = c.lower.match(/(\d+(?:\.\d+)?)\s*(?:-|to|\+)\s*(\d+(?:\.\d+)?)?/);
        if (rangeMatch) {
          const min = parseFloat(rangeMatch[1]);
          const hasPlus = c.lower.includes('+');
          const max = rangeMatch[2] ? parseFloat(rangeMatch[2]) : (hasPlus ? 99 : min);
          if (numVal >= min && numVal <= max) return c;
        }
        if (numVal === 0 && (c.lower.includes('fresher') || c.lower.includes('less than 1') || c.lower.includes('< 1') || c.lower === '0')) {
          return c;
        }
      }

      // 1b. Qualitative choice scale mapped from candidate's verified screening number
      if (numVal >= 3) {
        const highChoice = choices.find(c =>
          c.lower.includes('extensively') || c.lower.includes('expert') ||
          c.lower.includes('advanced') || c.lower.includes('frequently') ||
          c.lower.includes('high') || c.lower.includes('excellent') || c.lower === 'yes'
        );
        if (highChoice) return highChoice;
      } else if (numVal >= 1) {
        const midChoice = choices.find(c =>
          c.lower.includes('intermediate') || c.lower.includes('occasionally') ||
          c.lower.includes('moderate') || c.lower.includes('medium') || c.lower === 'yes'
        );
        if (midChoice) return midChoice;
      } else if (numVal === 0) {
        const lowChoice = choices.find(c =>
          c.lower === 'no' || c.lower.includes('beginner') || c.lower.includes('none')
        );
        if (lowChoice) return lowChoice;
      }
      return null;
    }

    // 1. Check Profile Screening Q&A Bank first!
    if (profile.screening && window.NaukriMatcher) {
      const match = window.NaukriMatcher.findScreeningAnswer(qText, profile.screening);
      if (match && match.answer !== undefined && match.answer !== null) {
        const targetAns = String(match.answer).toLowerCase().trim();
        const isPureNumeric = /^\d+(?:\.\d+)?$/.test(targetAns);

        if (!isPureNumeric) {
          // Exact or bounded text match for non-numeric answers (prevent 1-char options like "i" matching "immediate")
          const exact = choices.find(c =>
            c.lower === targetAns ||
            (targetAns.length >= 3 && c.lower.includes(targetAns) && new RegExp(`(?:^|[^a-z0-9])${targetAns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^a-z0-9])`, 'i').test(c.lower)) ||
            (c.lower.length >= 3 && targetAns.includes(c.lower) && new RegExp(`(?:^|[^a-z0-9])${c.lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^a-z0-9])`, 'i').test(targetAns)) ||
            (targetAns === 'yes' && (c.lower === 'yes' || c.lower.startsWith('yes,'))) ||
            (targetAns === 'no' && (c.lower === 'no' || c.lower.startsWith('no,')))
          );
          if (exact) return exact;

          // Notice period normalization
          if (window.NaukriMatcher.normalizeNoticePeriod) {
            const normTargetNotice = window.NaukriMatcher.normalizeNoticePeriod(targetAns);
            if (normTargetNotice) {
              const noticeChoice = choices.find(c => window.NaukriMatcher.normalizeNoticePeriod(c.lower) === normTargetNotice);
              if (noticeChoice) return noticeChoice;
            }
          }

          // Degree normalization
          if (window.NaukriMatcher.normalizeDegreeCategory) {
            const normTargetDeg = window.NaukriMatcher.normalizeDegreeCategory(targetAns);
            if (normTargetDeg) {
              const degChoice = choices.find(c => window.NaukriMatcher.normalizeDegreeCategory(c.lower) === normTargetDeg);
              if (degChoice) return degChoice;
            }
          }
        } else {
          // Pure numeric answer: check exact match first, then range/qualitative mapping (never "10+".includes("1"))
          const exactNum = choices.find(c => c.lower === targetAns);
          if (exactNum) return exactNum;
          const mapped = matchNumericOrQualitative(parseFloat(targetAns));
          if (mapped) return mapped;
        }
      }
    }

    // 2. Direct Candidate Profile Attributes
    // A. Notice Period / Availability (from profile)
    if (qLower.includes('notice') || qLower.includes('how soon') || qLower.includes('availability') || qLower.includes('joining')) {
      const userNotice = (profile.work?.targetRole?.noticePeriod || '').toLowerCase().trim();
      if (userNotice) {
        const directMatch = choices.find(c => c.lower.includes(userNotice) || userNotice.includes(c.lower));
        if (directMatch) return directMatch;

        if (window.NaukriMatcher?.normalizeNoticePeriod) {
          const normNotice = window.NaukriMatcher.normalizeNoticePeriod(userNotice);
          if (normNotice) {
            const normMatch = choices.find(c => window.NaukriMatcher.normalizeNoticePeriod(c.lower) === normNotice) ||
              (normNotice === 'immediate' ? choices.find(c => window.NaukriMatcher.normalizeNoticePeriod(c.lower) === '15days') : null);
            if (normMatch) return normMatch;
          }
        }
      }
    }

    // B. Current City / Location (handles both Yes/No confirmation and city-name choice lists)
    if (qLower.includes('located in') || qLower.includes('live in') || qLower.includes('reside in') || qLower.includes('current location') || qLower.includes('current city')) {
      const userCity = (profile.personal?.city || '').toLowerCase().trim();
      if (userCity) {
        const directCityChoice = choices.find(c =>
          c.lower === userCity ||
          (userCity.includes('bengaluru') && (c.lower.includes('bengaluru') || c.lower.includes('bangalore'))) ||
          (userCity.includes('bangalore') && (c.lower.includes('bengaluru') || c.lower.includes('bangalore'))) ||
          (userCity.length >= 4 && c.lower.includes(userCity))
        );
        if (directCityChoice) return directCityChoice;

        const hasYesNo = choices.some(c => c.lower === 'yes' || c.lower.startsWith('yes,')) &&
                         choices.some(c => c.lower === 'no' || c.lower.startsWith('no,'));
        if (hasYesNo) {
          const mentionsCity = qLower.includes(userCity) || (userCity.includes('bengaluru') && qLower.includes('bangalore'));
          const targetWord = mentionsCity ? 'yes' : 'no';
          const match = choices.find(c => c.lower === targetWord || c.lower.startsWith(targetWord));
          if (match) return match;
        }
      }
    }

    // C. Willingness to Relocate (from profile or screening bank)
    if (qLower.includes('relocate') || qLower.includes('relocation')) {
      const relocateScreening = profile.screening && window.NaukriMatcher?.findScreeningAnswer('relocate', profile.screening);
      const relocateYes = profile.work?.targetRole?.willingToRelocate === true ||
        (relocateScreening && /^yes$/i.test(String(relocateScreening.answer).trim()));
      if (relocateYes) {
        const yesMatch = choices.find(c => c.lower === 'yes' || c.lower.startsWith('yes'));
        if (yesMatch) return yesMatch;
      }
    }

    // C2. Immediate Joiner / Serving Notice
    if (qLower.includes('immediate joiner') || qLower.includes('join immediately') || qLower.includes('available immediately')) {
      const userNotice = (profile.work?.targetRole?.noticePeriod || '').toLowerCase().trim();
      const normNotice = window.NaukriMatcher?.normalizeNoticePeriod?.(userNotice);
      const targetWord = normNotice === 'immediate' ? 'yes' : 'no';
      const match = choices.find(c => c.lower === targetWord || c.lower.startsWith(targetWord));
      if (match) return match;
    }

    // C3. Gender
    if (qLower.includes('gender')) {
      const userGender = (profile.personal?.gender || '').toLowerCase().trim();
      if (userGender) {
        const match = choices.find(c => c.lower === userGender || c.lower.includes(userGender));
        if (match) return match;
      }
    }

    // D. Total/Relevant Years of Experience (ONLY if NOT asking about a specific skill!)
    const isSkillExp = window.NaukriMatcher?.isSkillSpecificExperienceQuestion
      ? window.NaukriMatcher.isSkillSpecificExperienceQuestion(qLower)
      : false;
    if ((qLower.includes('total experience') || qLower.includes('total exp') || qLower.includes('overall experience') || qLower.includes('total years of experience') || qLower.includes('relevant experience') || qLower.includes('relevant work experience') || qLower.includes('work experience') || qLower.includes('years of experience')) && !isSkillExp) {
      const rawExp = profile.work?.currentRole?.yearsExperience !== undefined
        ? profile.work.currentRole.yearsExperience
        : profile.autoApplierSettings?.userYearsExp;
      const totalExp = parseFloat(rawExp);
      if (!isNaN(totalExp)) {
        const mapped = matchNumericOrQualitative(totalExp);
        if (mapped) return mapped;
      }
    }

    // E. Education Degree / Qualification (from profile)
    if (qLower.includes('highest qualification') || qLower.includes('highest degree') || qLower.includes('education level')) {
      const userDegree = (profile.education?.degree || '').toLowerCase().trim();
      if (userDegree) {
        const directMatch = choices.find(c => c.lower.includes(userDegree) || userDegree.includes(c.lower));
        if (directMatch) return directMatch;

        if (window.NaukriMatcher?.normalizeDegreeCategory) {
          const normDeg = window.NaukriMatcher.normalizeDegreeCategory(userDegree);
          if (normDeg) {
            const normMatch = choices.find(c => window.NaukriMatcher.normalizeDegreeCategory(c.lower) === normDeg);
            if (normMatch) return normMatch;
          }
        }
      }
    }

    // ABSOLUTE RULE: If not matched by verified candidate profile data, NEVER guess!
    return null;
  }

  let isBotFilling = false;

  // Safely select an option element and synchronize React synthetic state
  function selectChoiceOption(choice) {
    if (!choice || !choice.element) return false;
    const el = choice.element;
    const input = choice.input || el.querySelector('input[type="checkbox"], input[type="radio"]');

    isBotFilling = true;
    try {
      if (input) {
        if (input.checked) return true; // Already selected

        // 1. Single direct click on input
        try {
          input.focus();
          input.click();
        } catch (_) {}

        // 2. If input didn't check (e.g. styled label or container captures click), click element once
        if (!input.checked) {
          try {
            el.focus();
            el.click();
          } catch (_) {}
        }

        // 3. React prototype setter fallback if still not checked
        if (!input.checked) {
          try {
            const proto = window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'checked')?.set;
            if (setter) {
              setter.call(input, true);
            } else {
              input.checked = true;
            }
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (_) {}
        }

        return Boolean(input.checked);
      } else {
        // Custom clickable element (div, span, li, chip)
        try {
          el.focus();
          el.click();
        } catch (_) {}
        return true;
      }
    } finally {
      isBotFilling = false;
    }
  }

  // Helper to extract and deduplicate real interactive choices from any scope
  function extractChoicesFromScope(scope) {
    if (!scope) return [];

    const candidates = Array.from(scope.querySelectorAll(
      'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="option"], ' +
      'label, li, [class*="option" i], [class*="choice" i], [class*="chip" i], ' +
      '[class*="pill" i], [class*="checkbox" i], [class*="radio" i], [class*="ans" i], button'
    )).filter(el => {
      if (!isElementVisible(el)) return false;
      if (el.id === 'apply-button' || el.id === 'naukri-btn-instant-apply' || el.closest('#naukri-auto-applier-pill') || el.closest('#naukri-standalone-auto-apply-btn')) return false;
      if ((el.classList?.contains && el.classList.contains('close')) || el.getAttribute?.('aria-label') === 'Close' || el.closest?.('.crossIcon, [class*="close" i]')) return false;

      // Never treat chat message history bubbles, bot field pills (.chipMsg), or action buttons as MCQ options
      const isExplicitOptionRole = el.matches?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="option"]');
      if (!isExplicitOptionRole && el.closest?.('[class*="bot-msg" i], [class*="botMsg" i], [class*="user-msg" i], [class*="userMsg" i], [class*="footer" i], [class*="botChips" i], .chipMsg')) {
        return false;
      }

      // Only accept <li> elements if they belong to a real choice/radio/checkbox control
      if (el.tagName === 'LI' && !isExplicitOptionRole && !el.querySelector('input[type="checkbox"], input[type="radio"], [role="radio"], [role="checkbox"]') && !el.closest('[class*="option" i], [class*="choice" i], [class*="chip" i], [class*="radio" i], [class*="checkbox" i], [role="radiogroup"], [role="listbox"]')) {
        return false;
      }

      // Skip standalone labels for text/select inputs (not radio/checkbox choices)
      if (el.tagName === 'LABEL') {
        const forId = el.getAttribute('for');
        const linked = forId ? document.getElementById(forId) : el.querySelector('input, select, textarea');
        if (linked && linked.type !== 'radio' && linked.type !== 'checkbox') return false;
        if (!linked && !el.closest('[class*="radio" i], [class*="checkbox" i], [class*="option" i], [class*="choice" i], [role="radiogroup"]')) return false;
      }

      const txt = (el.textContent || el.value || '').trim();
      if (!txt || txt.length < 1 || txt.length > 80) return false;
      const lower = txt.toLowerCase().replace(/\s+/g, ' ').trim();
      if (IGNORED_CHOICE_BUTTON_TEXTS.has(lower) || lower.includes('save & next') || lower.includes('save and next') || lower.includes('save & apply') || lower.includes('save and apply')) {
        return false;
      }
      return true;
    });

    const uniqueChoices = [];
    const seenTexts = new Set();

    for (const el of candidates) {
      const clickableEl = el.closest?.('label, li, [class*="option" i], [class*="choice" i], [class*="chip" i], [role="radio"], [role="checkbox"], [role="option"]') || el;
      const optText = (clickableEl.textContent || clickableEl.value || '').trim().replace(/\s+/g, ' ');
      const optKey = optText.toLowerCase();

      if (optKey.length < 1 || optKey.length > 80 || seenTexts.has(optKey)) continue;
      if (IGNORED_CHOICE_BUTTON_TEXTS.has(optKey)) continue;

      const isChecked = isChoiceSelected(clickableEl) || isChoiceSelected(el);

      seenTexts.add(optKey);
      uniqueChoices.push({
        element: clickableEl,
        input: (clickableEl.querySelector && clickableEl.querySelector('input')) || (el.tagName === 'INPUT' ? el : null),
        text: optText,
        lower: optKey,
        isChecked
      });
    }

    return uniqueChoices;
  }

  // Extract structured chatbot state (latest bot message, awaiting-reply status, visible chat input)
  function getChatbotState(container) {
    if (!container) return { chatInput: null, latestBotQuestion: '', awaitingBotResponse: false };

    let chatInput = container.querySelector(
      'input[placeholder*="message" i], textarea[placeholder*="message" i], ' +
      'input[placeholder*="type" i], textarea[placeholder*="type" i], ' +
      'input[placeholder*="answer" i], textarea[placeholder*="answer" i], ' +
      'input[placeholder*="reply" i], textarea[placeholder*="reply" i], ' +
      'input[class*="chat" i], textarea[class*="chat" i], ' +
      '[class*="chat-input" i] input, [class*="chat-input" i] textarea, ' +
      '[class*="chatbot-input" i] input, [class*="chatbot-input" i] textarea, ' +
      'div[contenteditable="true"]'
    );

    const userMsgNodes = Array.from(container.querySelectorAll(
      '[class*="user-msg" i], [class*="userMsg" i], [class*="user-message" i], [class*="userMessage" i], ' +
      '[class*="msg-right" i], [class*="right-msg" i], [class*="message-right" i], [class*="sender" i]'
    )).filter(m => isElementVisible(m) && (m.textContent || '').trim().length > 0);

    let botMsgNodes = Array.from(container.querySelectorAll(
      '[class*="bot-msg" i], [class*="botMsg" i], [class*="bot-message" i], [class*="botMessage" i], ' +
      '[class*="bot-text" i], [class*="msg-left" i], [class*="left-msg" i], [class*="message-left" i], ' +
      '[class*="botChips" i] .chipMsg, li.chatbot_ListItem .chipMsg, div[class*="bot" i] p, div[class*="bot" i] span'
    )).filter(m => {
      if (!isElementVisible(m)) return false;
      if (m.closest('[class*="user-msg" i], [class*="userMsg" i], [class*="msg-right" i]')) return false;
      const t = (m.textContent || '').trim();
      return t.length > 5 && !t.toLowerCase().includes('type message') && !t.includes('Auto-Applying');
    });

    if (botMsgNodes.length === 0) {
      botMsgNodes = Array.from(container.querySelectorAll(
        '[class*="chat-bubble" i], [class*="bubble" i], [class*="msgText" i], [class*="question" i]'
      )).filter(m => {
        if (!isElementVisible(m)) return false;
        if (m.closest('[class*="user" i], [class*="right" i], [class*="sender" i]')) return false;
        const t = (m.textContent || '').trim();
        return t.length > 5 && !t.toLowerCase().includes('type message') && !t.includes('Auto-Applying');
      });
    }

    if (!chatInput && (botMsgNodes.length > 0 || container.matches?.('[id*="chatbot" i], [class*="chatbot" i], [class*="chat-" i]'))) {
      const textInputs = Array.from(container.querySelectorAll('input[type="text"], input[type="number"], input:not([type]), textarea'))
        .filter(el => !el.disabled && isElementVisible(el));
      if (textInputs.length === 1) {
        chatInput = textInputs[0];
      }
    }

    const visibleChatInput = chatInput && !chatInput.disabled && isElementVisible(chatInput) ? chatInput : null;

    const lastBotEl = botMsgNodes.length > 0 ? botMsgNodes[botMsgNodes.length - 1] : null;
    const lastUserEl = userMsgNodes.length > 0 ? userMsgNodes[userMsgNodes.length - 1] : null;

    let awaitingBotResponse = false;
    if (lastBotEl && lastUserEl && typeof lastBotEl.compareDocumentPosition === 'function') {
      const pos = lastBotEl.compareDocumentPosition(lastUserEl);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
        awaitingBotResponse = true;
      }
    }

    let latestBotQuestion = lastBotEl ? (lastBotEl.textContent || '').toLowerCase().trim() : '';
    if (!latestBotQuestion && visibleChatInput) {
      const textNodes = Array.from(container.querySelectorAll('p, span, div')).filter(el => {
        if (!isElementVisible(el)) return false;
        if (el.querySelector('input, textarea, button')) return false;
        const t = (el.textContent || '').trim();
        return t.length > 6 && (t.includes('?') || t.toLowerCase().includes('experience') || t.toLowerCase().includes('years') || t.toLowerCase().includes('how many'));
      });
      if (textNodes.length > 0) {
        latestBotQuestion = (textNodes[textNodes.length - 1].textContent || '').toLowerCase().trim();
      }
    }

    return {
      chatInput: visibleChatInput,
      latestBotQuestion,
      awaitingBotResponse
    };
  }

  // Handle Screening Choices (MCQ, Checkboxes, Radios, Chatbot Option Lists)
  function handleScreeningChoices(containerArg, profile) {
    const container = containerArg || getActiveContainer() || document.body;
    if (!container || !profile) return 0;
    let filled = 0;

    // 1. Check for explicit question blocks (forms with multiple questions)
    const explicitBlocks = Array.from(container.querySelectorAll(
      'fieldset, [role="radiogroup"], .question-container, div[class*="Question" i], div[class*="question-wrapper" i], div[class*="form-group" i]'
    )).filter(b => isElementVisible(b) && b.querySelectorAll('input, label, li, [role="checkbox"], [role="radio"]').length > 0);

    if (explicitBlocks.length > 0) {
      for (const block of explicitBlocks) {
        const headerEl = block.querySelector('legend, h1, h2, h3, h4, h5, h6, [class*="title" i], [class*="header" i], [class*="label" i], p') || block;
        const qText = (headerEl.textContent || '').toLowerCase().trim();
        const choices = extractChoicesFromScope(block);
        if (choices.length === 0 || choices.some(c => c.isChecked)) continue;

        const bestChoice = evaluateBestChoice(qText, choices, profile);
        if (bestChoice && selectChoiceOption(bestChoice)) {
          filled++;
        }
      }
      if (filled > 0) return filled;
    }

    // 2. Chatbot or Single Questionnaire layout
    const botState = getChatbotState(container);
    let qText = botState.latestBotQuestion;
    if (!qText) {
      const heading = container.querySelector('h1, h2, h3, h4, h5, [class*="title" i], [class*="heading" i], [class*="question" i], p');
      if (heading) qText = (heading.textContent || '').toLowerCase().trim();
    }

    // Prefer the latest interactive choice group (avoids historical answered chatbot options masking a new question)
    const activeChoiceContainers = Array.from(container.querySelectorAll(
      '[class*="options" i], [class*="radio" i], [class*="checkbox" i], [class*="chip-group" i], [class*="chips" i], [role="radiogroup"], [role="listbox"]'
    )).filter(g => isElementVisible(g) && !g.closest('[class*="user-msg" i], [class*="userMsg" i]'));

    let handledActiveGroup = false;
    for (let idx = activeChoiceContainers.length - 1; idx >= 0; idx--) {
      const grpChoices = extractChoicesFromScope(activeChoiceContainers[idx]);
      if (grpChoices.length > 0) {
        handledActiveGroup = true;
        if (!grpChoices.some(c => c.isChecked)) {
          const bestChoice = evaluateBestChoice(qText, grpChoices, profile);
          if (bestChoice && selectChoiceOption(bestChoice)) {
            filled++;
            return filled;
          }
        }
        break;
      }
    }

    if (!handledActiveGroup) {
      const choices = extractChoicesFromScope(container);
      if (choices.length > 0 && !choices.some(c => c.isChecked)) {
        const bestChoice = evaluateBestChoice(qText, choices, profile);
        if (bestChoice && selectChoiceOption(bestChoice)) {
          filled++;
        }
      }
    }

    return filled;
  }

  // Handle Custom Dropdowns & Comboboxes (Notice period, experience, city, screening Q&A)
  async function handleCustomDropdowns(container, profile) {
    if (!container || !profile) return 0;
    let filled = 0;

    const dropdownContainers = Array.from(container.querySelectorAll(
      '[role="combobox"], .custom-select, div[class*="dropdown" i], div[class*="select-box" i], div[class*="selectContainer" i], div[class*="select-wrapper" i], div[class*="customSelect" i]'
    ));

    for (const drop of dropdownContainers) {
      if (!isElementVisible(drop)) continue;
      const label = getFieldLabelText(drop);
      if (!label) continue;

      let targetVal = null;
      if (profile.screening && window.NaukriMatcher) {
        const match = window.NaukriMatcher.findScreeningAnswer(label, profile.screening);
        if (match && match.answer) targetVal = match.answer;
      }

      if (!targetVal) {
        if (label.includes('notice period') || label.includes('availability') || label.includes('how soon')) {
          targetVal = profile.work?.targetRole?.noticePeriod || 'Immediate';
        } else if (label.includes('total exp') || label.includes('overall exp') || label.includes('years of exp') || label === 'experience') {
          const exp = profile.work?.currentRole?.yearsExperience;
          targetVal = exp !== undefined && exp !== null ? String(exp) : '1';
        } else if (label.includes('city') || label.includes('location')) {
          targetVal = profile.personal?.city || 'Bengaluru';
        }
      }

      if (!targetVal) continue;
      const targetStr = String(targetVal).toLowerCase().trim();

      const displayEl = drop.querySelector('[class*="selected" i], [class*="value" i], [class*="display" i], [role="button"], input');
      const currentSelected = ((displayEl ? (displayEl.value || displayEl.textContent) : drop.textContent) || '').toLowerCase().trim();
      if (currentSelected && currentSelected.includes(targetStr) && !currentSelected.includes('select') && !currentSelected.includes('choose')) {
        continue;
      }

      // Click the trigger to open the options list, then wait for React portal mount
      const trigger = drop.querySelector('input, [class*="trigger" i], [class*="arrow" i], [class*="selected" i], [class*="display" i], [role="button"]') || drop;
      triggerHumanClick(trigger);
      await new Promise(r => setTimeout(r, 180));

      // Search inside the dropdown first, then strictly scoped portal menus (never arbitrary page <li> items)
      const portalMenus = Array.from(document.querySelectorAll(
        '[role="listbox"], [role="menu"], [class*="dropdown-menu" i], [class*="dropdownMenu" i], [class*="select-menu" i], [class*="popover" i], [class*="options-list" i]'
      )).filter(m => isElementVisible(m) && !m.closest('#filter-freshness-menu, header, nav, .srp-jobtuple-wrapper, article.jobTuple, .jobTuple, [data-job-id]'));
      const searchScopes = [drop, ...portalMenus];
      let clickedOpt = false;
      for (const scope of searchScopes) {
        const options = Array.from(scope.querySelectorAll(
          '[role="option"], li[class*="item" i], div[class*="option" i], [class*="dropdownItem" i], [class*="dropdown-item" i], li'
        )).filter(opt => isElementVisible(opt) && !opt.closest('#filter-freshness-menu, header, nav, .srp-jobtuple-wrapper, article.jobTuple, .jobTuple, [data-job-id]'));

        const matchOpt = options.find(opt => {
          const txt = (opt.textContent || '').toLowerCase().trim();
          if (!txt) return false;
          if (txt === targetStr || txt.includes(targetStr)) return true;
          if (targetStr === 'immediate' && (txt.includes('15 days') || txt.includes('immediate') || txt.includes('less than'))) return true;
          if (window.NaukriMatcher?.normalizeNoticePeriod && window.NaukriMatcher.normalizeNoticePeriod(targetStr)) {
            return window.NaukriMatcher.normalizeNoticePeriod(txt) === window.NaukriMatcher.normalizeNoticePeriod(targetStr);
          }
          return false;
        });

        if (matchOpt) {
          triggerHumanClick(matchOpt);
          filled++;
          clickedOpt = true;
          break;
        }
      }
      if (!clickedOpt) {
        triggerHumanClick(trigger);
      }
    }

    return filled;
  }

  // Handle Chatbot / Conversational Questions & Quick Reply Chips
  function handleChatbotStep(container, profile) {
    if (!container || !profile) return 0;

    const botState = getChatbotState(container);
    if (botState.awaitingBotResponse) return 0;

    const chatInput = botState.chatInput;
    if (!chatInput) return 0;

    const qText = botState.latestBotQuestion;
    if (!qText) return 0;

    // 3. Dynamic Answer Engine: Evaluate profile & candidate knowledge bank
    let ans = null;

    // Rule 1: Profile Screening Bank Match
    if (profile.screening && window.NaukriMatcher) {
      const match = window.NaukriMatcher.findScreeningAnswer(qText, profile.screening);
      if (match && match.answer !== undefined && match.answer !== null && match.answer !== '') {
        ans = match.answer;
      }
    }

    // Rule 2: Total/Relevant Years of Experience (ONLY if question asks for total/overall/relevant work experience, not a specific tool!)
    const isSkillExp = window.NaukriMatcher?.isSkillSpecificExperienceQuestion
      ? window.NaukriMatcher.isSkillSpecificExperienceQuestion(qText)
      : false;
    if (!ans && (
      qText.includes('total experience') ||
      qText.includes('total exp') ||
      qText.includes('overall experience') ||
      qText.includes('total years of experience') ||
      qText.includes('relevant experience') ||
      qText.includes('relevant work experience') ||
      qText.includes('work experience') ||
      qText.includes('years of experience')
    ) && !isSkillExp) {
      const totalExp = profile.work?.currentRole?.yearsExperience !== undefined
        ? profile.work.currentRole.yearsExperience
        : profile.autoApplierSettings?.userYearsExp;
      if (totalExp !== undefined && totalExp !== null) {
        ans = String(totalExp);
      }
    }

    // Rule 3: Salary & CTC (from profile)
    if (!ans) {
      if (qText.includes('current ctc') || qText.includes('current salary') || qText.includes('fixed ctc') || qText.includes('present salary') || qText.includes('fixed annual')) {
        const curSal = profile.work?.currentRole?.currentSalary ?? profile.currentCtc;
        if (curSal !== undefined && curSal !== null && String(curSal).trim() !== '') {
          ans = String(curSal);
        }
      } else if (qText.includes('expected ctc') || qText.includes('expected salary') || qText.includes('desired salary')) {
        const expSal = profile.work?.targetRole?.expectedSalary ?? profile.expectedCtc;
        if (expSal !== undefined && expSal !== null && String(expSal).trim() !== '') {
          ans = String(expSal);
        }
      }
    }

    // Rule 4: Notice Period & Availability (from profile)
    if (!ans && (qText.includes('notice period') || qText.includes('availability') || qText.includes('how soon') || qText.includes('joining'))) {
      if (profile.work?.targetRole?.noticePeriod) {
        ans = String(profile.work.targetRole.noticePeriod);
      }
    }

    // Rule 5: City / Location (from profile — ignore relocation prompts handled by Rule 6)
    if (!ans && !qText.includes('relocat') && (qText.includes('city') || qText.includes('current location') || qText.includes('where do you live') || qText.includes('where are you located') || qText.includes('your location') || qText.includes('preferred location'))) {
      const cityVal = profile.personal?.city || (profile.work?.targetRole?.targetLocation ? String(profile.work.targetRole.targetLocation).split(',')[0].trim() : '');
      if (cityVal) {
        ans = String(cityVal);
      }
    }

    // Rule 6: Relocation (from profile)
    if (!ans && (qText.includes('relocate') || qText.includes('relocation'))) {
      if (profile.work?.targetRole?.willingToRelocate === true) {
        ans = 'Yes';
      }
    }

    // Rule 7: Qualification / Education (from profile)
    if (!ans && (qText.includes('highest qualification') || qText.includes('highest degree') || qText.includes('education level'))) {
      if (profile.education?.degree) {
        ans = String(profile.education.degree);
      }
    }

    // ABSOLUTE RULE: If no answer was derived from profile or screening bank, STOP!
    if (ans === null || ans === undefined || ans === '') {
      return 0;
    }

    // 4. Check for matching quick reply chips first
    const chips = extractChoicesFromScope(container);
    if (chips.length > 0) {
      const bestChip = evaluateBestChoice(qText, chips, profile) || chips.find(c => {
        const t = c.lower;
        const a = String(ans).toLowerCase();
        return t === a || (a.length >= 3 && t.includes(a));
      });
      if (bestChip && selectChoiceOption(bestChip)) {
        return 1;
      }
    }

    // 5. Submit text into Chat Input (never re-send if this exact bot bubble was already answered)
    if (container.dataset.lastAnsweredBotQ === qText) {
      return 0;
    }

    isBotFilling = true;
    try {
      setReactInputValue(chatInput, ans);
    } finally {
      isBotFilling = false;
    }
    container.dataset.lastAnsweredBotQ = qText;

    // Click inner .sendMsg Save button first (so clicks fire on both .sendMsg and parent #sendMsg_...), then fallback selectors
    const sendBtn =
      container.querySelector('.send .sendMsg, .sendMsg') ||
      container.querySelector(
        '[id*="sendMsg_"], button[class*="send" i], [class*="send-icon" i], [class*="sendBtn" i], ' +
        '[aria-label*="send" i], button[type="submit"], [class*="enter" i], svg[class*="send" i]'
      ) ||
      chatInput.nextElementSibling;

    const sendDisabled = sendBtn && (sendBtn.classList?.contains('disabled') || sendBtn.closest?.('.disabled'));
    if (sendBtn && sendBtn !== chatInput && !sendDisabled && isElementVisible(sendBtn)) {
      triggerHumanClick(sendBtn);
    } else {
      const chatBarSaveBtn = Array.from(container.querySelectorAll('.sendMsg, button, [role="button"], div[class*="btn" i]'))
        .find(b => {
          if (b === chatInput || b.classList?.contains('sendMsgbtn_container') || b.closest?.('.disabled') || !isElementVisible(b)) return false;
          const t = (b.textContent || b.value || '').toLowerCase().trim();
          return t === 'save' || t === 'send' || t === 'next' || t === 'submit';
        });
      if (chatBarSaveBtn) {
        triggerHumanClick(chatBarSaveBtn);
      } else if (chatInput.form) {
        try {
          if (typeof chatInput.form.requestSubmit === 'function') {
            chatInput.form.requestSubmit();
          } else {
            chatInput.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          }
        } catch (_) {}
      } else {
        try {
          ['keydown', 'keypress', 'keyup'].forEach(eventType => {
            chatInput.dispatchEvent(new KeyboardEvent(eventType, {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true
            }));
          });
        } catch (_) {}
      }
    }

    return 1;
  }

  // Handle Resume Selection in Drawer
  function handleResumeSelection(container, profile) {
    if (!container) return false;

    const resumeCards = Array.from(container.querySelectorAll('[data-testid*="resume"], [class*="resume-card"], [class*="resumeCard"], div[role="radio"][class*="resume"], div.uploaded-resume'));
    if (resumeCards.length === 0) return false;

    const targetName = (profile?.work?.targetRole?.targetResumeName || '').toLowerCase().trim();
    let cardToSelect = null;

    if (targetName) {
      cardToSelect = resumeCards.find(c => c.textContent.toLowerCase().includes(targetName));
    }
    if (!cardToSelect) {
      cardToSelect = resumeCards[0];
    }

    if (cardToSelect && !cardToSelect.classList.contains('selected') && cardToSelect.getAttribute('aria-checked') !== 'true') {
      triggerHumanClick(cardToSelect);
      return true;
    }
    return false;
  }

  // Harvest all answered fields in container and save to profile.screening
  function harvestAllContainerAnswers(container) {
    if (!container) return;
    try {
      chrome.storage.local.get(['userProfile'], (res) => {
        const profile = res?.userProfile || {};
        profile.screening = profile.screening || [];

        // Harvest filled inputs
        const inputs = Array.from(container.querySelectorAll('input:not([type="hidden"]), textarea, select'));
        inputs.forEach(el => {
          if (el.type === 'radio' || el.type === 'checkbox') {
            if (el.checked) {
              const label = getFieldLabelText(el);
              const val = (el.parentElement?.textContent || el.value || 'Yes').trim().replace(/\s+/g, ' ');
              if (label && val) autoSaveLearnedQA(label, val, profile);
            }
          } else if (el.value && el.value.trim().length > 0) {
            const label = getFieldLabelText(el);
            if (label) autoSaveLearnedQA(label, el.value.trim(), profile);
          }
        });

        // Harvest selected choices/chips
        const choices = extractChoicesFromScope(container);
        choices.forEach(c => {
          if (c.isChecked) {
            const label = getFieldLabelText(c.element);
            if (label && c.text) autoSaveLearnedQA(label, c.text, profile);
          }
        });
      });
    } catch (_) {}
  }

  // Auto-Learn manual user edits into profile (ignores programmatic bot fills)
  function attachAutoLearnListeners(container) {
    if (!container || !container.dataset || container.dataset.naukriAutoLearnAttached) return;
    container.dataset.naukriAutoLearnAttached = 'true';

    // 1. Listen for changes on inputs, textareas, selects
    container.addEventListener('change', (e) => {
      if (isBotFilling) return;
      const el = e.target;
      if (!el) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        const val = el.type === 'checkbox' ? (el.checked ? (el.value || 'Yes') : '') : (el.value || '').trim();
        if (!val) return;
        const qText = getFieldLabelText(el);
        if (qText && qText.length > 5) {
          autoSaveLearnedQA(qText, val);
        }
      }
    }, true);

    // 2. Listen for clicks on choices, chips, radio buttons, checkboxes
    container.addEventListener('click', (e) => {
      if (isBotFilling) return;
      const target = e.target;
      if (!target) return;
      const choiceEl = target.closest('[role="radio"], [role="checkbox"], [role="option"], [class*="chip" i], [class*="option" i], [class*="choice" i]');
      if (choiceEl && container.contains(choiceEl)) {
        setTimeout(() => {
          const qText = getFieldLabelText(choiceEl);
          const val = (choiceEl.textContent || '').trim().replace(/\s+/g, ' ');
          if (qText && val && val.length < 80 && !IGNORED_CHOICE_BUTTON_TEXTS.has(val.toLowerCase())) {
            autoSaveLearnedQA(qText, val);
          }
        }, 150);
      }
    }, true);

    // 3. When user manually clicks Submit or Save & Apply in drawer, harvest ALL answers
    const submitButtons = container.querySelectorAll('button, [role="button"], input[type="submit"]');
    submitButtons.forEach(btn => {
      const txt = (btn.textContent || btn.value || '').toLowerCase().trim();
      if (txt.includes('apply') || txt.includes('submit') || txt === 'save' || txt.includes('save &')) {
        btn.addEventListener('click', (e) => {
          if (isBotFilling || !e.isTrusted) return;
          harvestAllContainerAnswers(container);
        });
      }
    });
  }

  // Normalize salary value ("4 LPA" vs "400000") according to target field units
  function formatSalaryForInput(valToSet, isLpaInput) {
    const rawStr = String(valToSet).trim();
    const lpaMatch = rawStr.match(/^(\d+(?:\.\d+)?)\s*(?:lpa|lac|lacs|lakh|lakhs)$/i);
    if (lpaMatch) {
      const numLpa = parseFloat(lpaMatch[1]);
      return isLpaInput ? String(numLpa) : String(Math.round(numLpa * 100000));
    }
    const numVal = parseFloat(rawStr.replace(/,/g, ''));
    if (isLpaInput && !isNaN(numVal) && numVal > 10000) {
      return (numVal / 100000).toFixed(1).replace(/\.0$/, '');
    }
    return rawStr;
  }

  // Fill current step fields
  async function fillCurrentStep(profile, containerArg) {
    const container = containerArg || getActiveContainer() || document.body;
    if (!container || !profile) return { filled: 0, chatbotSent: false };

    attachAutoLearnListeners(container);
    let filledCount = 0;
    let chatbotSent = false;

    // 1. Screening Choices (MCQ, Checkboxes, Radios, Chatbot Option Lists)
    const choiceFilled = handleScreeningChoices(container, profile);
    filledCount += choiceFilled;

    // 2. Radio groups & Chips
    const radioFilled = handleRadioGroups(container, profile);
    filledCount += radioFilled;

    // 3. Custom Dropdowns & Comboboxes
    filledCount += await handleCustomDropdowns(container, profile);

    // 4. Chatbot Conversational Steps (only type into chatInput if choices did not already answer this turn)
    if (choiceFilled === 0 && radioFilled === 0) {
      const chatFilled = handleChatbotStep(container, profile);
      if (chatFilled > 0) {
        filledCount += chatFilled;
        chatbotSent = true;
      }
    }

    // 5. Resume selection
    if (handleResumeSelection(container, profile)) {
      filledCount++;
    }

    // 6. Standard Inputs, Textareas & Selects
    const inputs = Array.from(container.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input:not([type]), textarea, select'));
    const botState = getChatbotState(container);

    for (const el of inputs) {
      if (!isElementVisible(el) || el.disabled) continue;
      if (el.type === 'radio' || el.type === 'checkbox' || el.type === 'submit' || el.type === 'button') continue;
      if (el === botState.chatInput) continue;
      if (el.value && el.value.trim().length > 0) continue;

      const label = getFieldLabelText(el);
      if (!label) continue;

      let valToSet = null;

      // 1. Screening Q&A check FIRST for skill-specific queries (e.g. "Experience in Python", "Experience in SQL")
      if (profile.screening && window.NaukriMatcher) {
        const match = window.NaukriMatcher.findScreeningAnswer(label, profile.screening);
        if (match && match.answer !== undefined && match.answer !== null && match.answer !== '') {
          valToSet = match.answer;
        }
      }

      // 2. Personal & Contact Details (Specific labels first!)
      if (valToSet === null || valToSet === undefined || valToSet === '') {
        if (label.includes('first name')) valToSet = profile.personal?.firstName || (profile.personal?.fullName || '').split(/\s+/)[0];
        else if (label.includes('last name')) valToSet = profile.personal?.lastName || (profile.personal?.fullName || '').split(/\s+/).slice(1).join(' ');
        else if (label.includes('candidate name') || label.includes('full name') || label.includes('your name') || label === 'name') valToSet = profile.personal?.fullName;
        else if (label.includes('email')) valToSet = profile.personal?.email;
        else if (label.includes('phone') || label.includes('mobile') || label.includes('contact')) valToSet = profile.personal?.phone;
        else if (label.includes('linkedin')) valToSet = profile.personal?.linkedin;
        else if (label.includes('github')) valToSet = profile.personal?.github;
        else if (label.includes('gender')) valToSet = profile.personal?.gender;
        else if ((label.includes('city') || label.includes('location')) && !/\b(relocat|willing|commute|preferred\s+shift)\b/i.test(label)) valToSet = profile.personal?.city;

        // Work & Experience Details
        else if (label.includes('current title') || label.includes('designation') || label.includes('current role')) valToSet = profile.work?.currentRole?.jobTitle;
        else if ((label.includes('company') || label.includes('employer') || label.includes('organization')) && !/\b(why|about|join|reason|interest|describe)\b/i.test(label)) valToSet = profile.work?.currentRole?.company;
        else if ((label.includes('total exp') || label.includes('overall exp') || label.includes('relevant exp') || label.includes('work exp') || label.includes('years of exp') || label === 'experience') && !(window.NaukriMatcher?.isSkillSpecificExperienceQuestion?.(label))) {
          valToSet = profile.work?.currentRole?.yearsExperience;
        }
        else if (label.includes('current ctc') || label.includes('current salary') || label.includes('fixed ctc') || label.includes('present salary') || label.includes('current annual') || label.includes('fixed annual') || label.includes('last drawn')) valToSet = profile.work?.currentRole?.currentSalary;
        else if (label.includes('expected ctc') || label.includes('expected salary') || label.includes('expected annual') || label.includes('desired salary') || label.includes('expected compensation')) valToSet = profile.work?.targetRole?.expectedSalary;
        else if (label.includes('notice period') || label.includes('availability')) valToSet = profile.work?.targetRole?.noticePeriod;

        // Education Details
        else if (label.includes('degree') || label.includes('qualification')) valToSet = profile.education?.degree;
        else if (label.includes('major') || label.includes('specialization') || label.includes('branch') || label.includes('stream')) valToSet = profile.education?.major;
        else if (label.includes('university') || label.includes('college') || label.includes('institute')) valToSet = profile.education?.university;
        else if (label.includes('graduation') || label.includes('passing year')) valToSet = profile.education?.graduationYear;
      }

      if (valToSet !== null && valToSet !== undefined && valToSet !== '') {
        const isSalaryField = label.includes('ctc') || label.includes('salary') || label.includes('lpa') || label.includes('lakh') || label.includes('lacs');
        if (isSalaryField) {
          const isLpaInput = (el.max && parseFloat(el.max) <= 100) || label.includes('lacs') || label.includes('lpa') || label.includes('in lakh');
          valToSet = formatSalaryForInput(valToSet, isLpaInput);
        }

        isBotFilling = true;
        try {
          if (el.tagName.toLowerCase() === 'select') {
            const targetLow = String(valToSet).toLowerCase().trim();
            const opts = Array.from(el.options);
            const escapedTarget = targetLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapedTarget}(?=$|[^a-z0-9])`, 'i');
            const chosenOpt =
              opts.find(opt => opt.textContent.toLowerCase().trim() === targetLow || opt.value.toLowerCase().trim() === targetLow) ||
              opts.find(opt => boundaryRe.test(opt.textContent.toLowerCase()) || boundaryRe.test(opt.value.toLowerCase())) ||
              (targetLow.length >= 4 ? opts.find(opt => opt.textContent.toLowerCase().includes(targetLow) || opt.value.toLowerCase().includes(targetLow)) : null);
            if (chosenOpt) {
              el.value = chosenOpt.value;
              el.dispatchEvent(new Event('change', { bubbles: true }));
              filledCount++;
            }
          } else {
            if (setReactInputValue(el, valToSet)) {
              filledCount++;
            }
          }
        } finally {
          isBotFilling = false;
        }
      }
    }

    return { filled: filledCount, chatbotSent };
  }

  // Check if mandatory or screening questions remain unanswered in container
  function hasUnansweredQuestions(containerArg) {
    const container = containerArg || getActiveContainer();
    if (!container || container === document.body || container === document.documentElement) {
      return false;
    }

    // 1. Check for visible validation error messages inside container
    const errorEls = Array.from(container.querySelectorAll(
      '.errMsg, [class*="error" i], [class*="err-msg" i], [class*="validation" i], [class*="feedback-error" i]'
    )).filter(el => {
      if (!isElementVisible(el)) return false;
      const txt = (el.textContent || '').trim().toLowerCase();
      return (
        txt.includes('mandatory') ||
        txt.includes('required') ||
        txt.includes('please select') ||
        txt.includes('please enter') ||
        txt.includes('fill this') ||
        txt.includes('answer this') ||
        txt.includes('cannot be blank') ||
        txt.includes('cannot be empty')
      );
    });
    if (errorEls.length > 0) return true;

    const botState = getChatbotState(container);

    // 2. Check for empty visible text/numeric/textarea inputs (excluding chatbot message box which clears on send!)
    const textInputs = Array.from(container.querySelectorAll(
      'input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="submit"]):not([type="button"]):not([type="file"]):not([type="reset"]), textarea'
    )).filter(el => {
      if (!isElementVisible(el) || el.disabled || el.readOnly) return false;
      if (el === botState.chatInput) return false;
      if (el.id === 'naukri-btn-instant-apply' || el.closest('#naukri-auto-applier-pill') || el.closest('#naukri-standalone-auto-apply-btn')) return false;
      if (el.closest('header, nav, .search-box, form[name="searchForm"]')) return false;
      if (!el.required && el.getAttribute('aria-required') !== 'true') {
        const lbl = getFieldLabelText(el);
        if (/\boptional\b/i.test(lbl)) return false;
      }
      return (el.value || '').trim() === '';
    });
    if (textInputs.length > 0) return true;

    // 3. Check for unanswered radio groups (group with no radio checked)
    const radioGroups = {};
    const radios = Array.from(container.querySelectorAll('input[type="radio"]')).filter(r => {
      if (r.disabled) return false;
      return isElementVisible(r) || (r.parentElement && isElementVisible(r.parentElement));
    });
    radios.forEach(r => {
      const parentGroup = r.closest('.question-container, div[class*="question" i], fieldset, [role="radiogroup"]');
      const groupName = r.name || (parentGroup ? 'group_' + (parentGroup.innerText || parentGroup.textContent || '').slice(0, 30) : 'default');
      if (!radioGroups[groupName]) radioGroups[groupName] = [];
      radioGroups[groupName].push(r);
    });
    for (const group of Object.values(radioGroups)) {
      if (!group.some(r => r.checked)) return true;
    }

    // 4. Check for unanswered checkbox questions
    const checkboxMap = new Map();
    const checkboxes = Array.from(container.querySelectorAll('input[type="checkbox"]')).filter(c => {
      if (c.disabled) return false;
      return isElementVisible(c) || (c.parentElement && isElementVisible(c.parentElement));
    });
    for (const cb of checkboxes) {
      const parentQ = cb.closest('.question-container, div[class*="question" i], [role="group"], fieldset, ul, div[class*="field" i]');
      const groupKey = cb.name || (parentQ ? parentQ : cb.parentElement);
      if (!checkboxMap.has(groupKey)) checkboxMap.set(groupKey, []);
      checkboxMap.get(groupKey).push(cb);
    }
    for (const cbs of checkboxMap.values()) {
      if (cbs.length > 1) {
        if (!cbs.some(c => c.checked)) return true;
      } else if (cbs.length === 1) {
        const singleCb = cbs[0];
        const cbText = (singleCb.parentElement?.textContent || '').toLowerCase();
        if (singleCb.required || cbText.includes('mandatory') || cbText.includes('required') || singleCb.hasAttribute('aria-required')) {
          if (!singleCb.checked) return true;
        }
      }
    }

    // 5. Check explicit question/chip/radio blocks for custom selectable options (NOT arbitrary <li> or buttons)
    const questionBlocks = Array.from(container.querySelectorAll(
      'fieldset, [role="radiogroup"], .question-container, div[class*="question" i], div[class*="Question" i], div[class*="radio-group" i], div[class*="chip-group" i]'
    )).filter(q => isElementVisible(q));

    for (const block of questionBlocks) {
      const choices = extractChoicesFromScope(block);
      if (choices.length > 1 && !choices.some(c => c.isChecked)) {
        return true;
      }
    }

    // 6. Check chatbot active state ONLY if there is an unanswered bot question and no reply/selected choice
    if (botState.chatInput && !botState.awaitingBotResponse && botState.latestBotQuestion) {
      const qLower = botState.latestBotQuestion;
      const isClosingPrompt = /\b(thank\s*you|thanks|all\s*set|click\s*(?:on\s*)?(?:submit|apply|save)|ready\s*to\s*submit|application\s*is\s*ready)\b/i.test(qLower);
      if (!isClosingPrompt) {
        const chatInputVal = (botState.chatInput.value || botState.chatInput.textContent || '').trim();
        const containerChoices = extractChoicesFromScope(container);
        const hasSelectedChoice = containerChoices.some(c => c.isChecked);
        if (chatInputVal === '' && !hasSelectedChoice) {
          return true;
        }
      }
    } else if (!botState.chatInput) {
      const customChoiceGroups = Array.from(container.querySelectorAll('[class*="chip-group" i], [class*="chips" i], [class*="options" i], [role="listbox"]')).filter(isElementVisible);
      for (const grp of customChoiceGroups) {
        const grpChoices = extractChoicesFromScope(grp);
        if (grpChoices.length > 1 && !grpChoices.some(c => c.isChecked)) {
          return true;
        }
      }
    }

    // 7. Check for unselected native <select> dropdowns
    const selects = Array.from(container.querySelectorAll('select')).filter(s => isElementVisible(s) && !s.disabled);
    const unselectedSelects = selects.filter(s => s.selectedIndex <= 0 && (!s.value || s.value === '' || s.value === '0'));
    if (unselectedSelects.length > 0) return true;

    // 8. Check for custom dropdowns showing placeholder text in their display/trigger
    const customDropdowns = Array.from(container.querySelectorAll('[role="combobox"], .custom-select, div[class*="dropdown" i]')).filter(isElementVisible);
    for (const drop of customDropdowns) {
      const displayEl = drop.querySelector('[class*="selected" i], [class*="value" i], [class*="placeholder" i], [class*="display" i], [role="button"], input');
      const txt = ((displayEl ? (displayEl.value || displayEl.textContent) : drop.textContent) || '').toLowerCase().trim();
      if (/^(select|choose|please select|select\s+.*|choose\s+.*)$/.test(txt)) {
        return true;
      }
    }

    return false;
  }

  // Advance or Submit with Button Discovery Hierarchy
  async function advanceOrSubmit(containerArg) {
    const container = containerArg || getActiveContainer();
    // ABSOLUTE RULE: NEVER advance or submit if no drawer is active or on document.body!
    if (!container || container === document.body || container === document.documentElement || container === document) {
      return { action: 'none' };
    }

    // STOP if mandatory questions are still unanswered - NEVER force submit!
    if (hasUnansweredQuestions(container)) {
      return { action: 'unresolved', reason: 'unanswered_questions' };
    }

    const buttons = Array.from(container.querySelectorAll(
      '.sendMsg, button, a[role="button"], input[type="submit"], [role="button"], div[class*="btn" i], div[class*="button" i], [class*="apply-btn" i]'
    )).filter(b => {
      if (!isElementVisible(b)) return false;
      if (b.classList.contains('sendMsgbtn_container') || b.closest('.disabled')) return false;
      if (b.classList.contains('close') || b.getAttribute('aria-label') === 'Close' || b.closest('.crossIcon, [class*="close" i]')) return false;
      if (b.id === 'naukri-btn-instant-apply' || b.closest('#naukri-auto-applier-pill') || b.closest('#naukri-standalone-auto-apply-btn')) return false;
      if (b.id === 'apply-button' || b.classList.contains('apply-button')) return false;
      if (b.closest('#job_header, .styles_job-header-container___0wLZ, [class*="job-header"], [class*="apply-button-container"], .styles_jhc__apply-button-container__5Bqnb')) return false;
      return true;
    });

    // 1. Check for Submit button FIRST
    const submitBtn = buttons.find(b => {
      const text = (b.textContent || b.value || '').toLowerCase().trim();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase().trim();
      const id = (b.id || '').toLowerCase();
      const cl = (typeof b.className === 'string' ? b.className : '').toLowerCase();
      return (
        text === 'apply' ||
        text === 'apply now' ||
        text === 'submit application' ||
        text === 'submit' ||
        text === 'submit your application' ||
        text === 'save & apply' ||
        text === 'save and apply' ||
        text === 'send application' ||
        text === 'i am interested' ||
        text === 'i\'m interested' ||
        text === 'confirm & apply' ||
        text === 'confirm' ||
        text === 'done' ||
        aria.includes('submit') ||
        id.includes('submit') ||
        cl.includes('submit') ||
        cl.includes('apply-btn') ||
        cl.includes('drawer-apply')
      );
    });

    if (submitBtn) {
      if (hasUnansweredQuestions(container)) {
        return { action: 'unresolved', reason: 'unanswered_questions' };
      }
      let attempts = 0;
      while ((submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true' || submitBtn.classList.contains('disabled')) && attempts < 10) {
        await new Promise(r => setTimeout(r, 200));
        attempts++;
      }
      if (hasUnansweredQuestions(container) || submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true' || submitBtn.classList.contains('disabled')) {
        return { action: 'unresolved', reason: 'unanswered_questions' };
      }
      triggerHumanClick(submitBtn);
      return { action: 'submitted', button: submitBtn };
    }

    // 2. Check for Continue / Next / Save (chatbot step) / Review / Save & Next button
    const continueBtn = buttons.find(b => {
      const text = (b.textContent || b.value || '').toLowerCase().trim();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase().trim();
      if (text === 'save job' || text === 'saved') return false;
      return (
        text === 'continue' ||
        text === 'next' ||
        text === 'review' ||
        text === 'save' ||
        text === 'save & continue' ||
        text === 'save and continue' ||
        text.includes('proceed') ||
        text.includes('save & next') ||
        text.includes('save and next') ||
        aria.includes('next') ||
        aria.includes('continue')
      );
    });

    if (continueBtn) {
      let attempts = 0;
      while ((continueBtn.disabled || continueBtn.getAttribute('aria-disabled') === 'true' || continueBtn.classList.contains('disabled')) && attempts < 10) {
        await new Promise(r => setTimeout(r, 200));
        attempts++;
      }
      if (continueBtn.disabled || continueBtn.getAttribute('aria-disabled') === 'true' || continueBtn.classList.contains('disabled')) {
        return { action: 'unresolved', reason: 'unanswered_questions' };
      }
      triggerHumanClick(continueBtn);
      return { action: 'advanced', button: continueBtn };
    }

    // 3. Fallback: Drawer Footer Primary Action Button (strictly excludes non-action/negative buttons)
    const excludedFallbackTexts = ['cancel', 'skip', 'close', 'back', 'previous', 'upload', 'edit', 'change', 'clear', 'save job', 'saved', 'resume'];
    const drawerActionBtn = buttons.find(b => {
      const text = (b.textContent || b.value || '').toLowerCase().trim();
      if (!text || excludedFallbackTexts.some(ex => text === ex || text.includes(ex))) return false;
      const isFooterOrBottom = b.closest('[class*="footer" i], [class*="bottom" i], [class*="action" i]');
      const cl = (typeof b.className === 'string' ? b.className : '').toLowerCase();
      const isPrimary = cl.includes('primary') || cl.includes('submit') || cl.includes('apply');
      return isFooterOrBottom && isPrimary;
    });

    if (drawerActionBtn) {
      if (hasUnansweredQuestions(container)) {
        return { action: 'unresolved', reason: 'unanswered_questions' };
      }
      let attempts = 0;
      while ((drawerActionBtn.disabled || drawerActionBtn.getAttribute('aria-disabled') === 'true' || drawerActionBtn.classList.contains('disabled')) && attempts < 10) {
        await new Promise(r => setTimeout(r, 200));
        attempts++;
      }
      if (hasUnansweredQuestions(container) || drawerActionBtn.disabled || drawerActionBtn.getAttribute('aria-disabled') === 'true' || drawerActionBtn.classList.contains('disabled')) {
        return { action: 'unresolved', reason: 'unanswered_questions' };
      }
      triggerHumanClick(drawerActionBtn);
      return { action: 'submitted', button: drawerActionBtn };
    }

    return { action: 'none' };
  }

  // Check if application is already submitted
  function isApplicationSubmitted(containerArg) {
    const scope = containerArg || document;
    const isScopedElement = scope !== document && scope !== document.body && scope !== document.documentElement;
    const scopeText = isScopedElement ? (scope.textContent || '').toLowerCase() : '';

    // Rejection / error checks (DO NOT treat rejection as submitted)
    const bodyTextLower = (document.body?.innerText ?? document.body?.textContent ?? '').toLowerCase();
    if (
      scopeText.includes('your application was not accepted') ||
      scopeText.includes('application was not accepted') ||
      scopeText.includes('please answer all mandatory questions') ||
      scopeText.includes('due to incomplete information') ||
      bodyTextLower.includes('your application was not accepted')
    ) {
      return false;
    }

    const successRegex = /(applied successfully|application sent|successfully applied|you have applied to this job|you have successfully applied|you have applied|application submitted|your application has been submitted|application has been sent|application received|we have received your application|your response has been recorded|your responses have been saved|thank you for applying|thanks for applying)/i;

    // 1. Definite DOM badge transition on job header (#apply-button -> #already-applied)
    const headerAppliedEl = document.querySelector(
      '#job_header #already-applied, #job_header .already-applied, [class*="job-header"] #already-applied, [class*="job-header"] .already-applied, [class*="jd-header"] .already-applied, [class*="apply-button-container"] [id*="already-applied"]'
    );
    const alreadyEl = document.getElementById('already-applied') ||
                      headerAppliedEl ||
                      document.querySelector('[id*="already-applied"]');
    if (alreadyEl) {
      const st = window.getComputedStyle ? window.getComputedStyle(alreadyEl) : null;
      const notHidden = !st || (st.display !== 'none' && st.visibility !== 'hidden');
      const applyBtnGone = !document.getElementById('apply-button');
      if (isElementVisible(alreadyEl) || (notHidden && applyBtnGone)) {
        return true;
      }
    }

    const applyBtn = document.getElementById('apply-button') ||
                     document.querySelector('button.apply-button, [class*="apply-button"]');
    if (applyBtn) {
      const txt = (applyBtn.textContent || applyBtn.value || '').trim().toLowerCase();
      if (txt === 'applied' || txt === 'already applied' || (applyBtn.disabled && txt.includes('applied'))) {
        return true;
      }
    }

    // Never treat job-description/greeting text as submitted while an open drawer still has unanswered questions
    const activeDrawer = getActiveContainer();
    const drawerHasPendingQuestions = Boolean(activeDrawer && activeDrawer !== document.body && hasUnansweredQuestions(activeDrawer));

    // 2. Scoped confirmation text (inside drawer/chatbot when not showing unanswered questions, or explicitly inside confirmation banner)
    if (isScopedElement && successRegex.test(scopeText)) {
      if (!hasUnansweredQuestions(scope)) {
        return true;
      }
    }

    // 3. Dedicated saveApply landing page OR visible toast / status / chatbot confirmation nodes (never raw JD body/scripts)
    if (window.location.pathname.includes('/myapply/saveApply') && successRegex.test(bodyTextLower)) {
      return true;
    }

    const toastNodes = document.querySelectorAll(
      '[class*="toast" i], [role="alert"], [class*="snackbar" i], .apply-message, [class*="apply-status" i], ' +
      '[class*="applySuccess" i], .apply-success, [class*="apply-success" i], [class*="applied-toast" i], ' +
      '[class*="success-msg" i], [class*="applied-msg" i], .msg-success, [class*="toast-success" i], [class*="successToast" i]'
    );
    const toastNegativeRegex = /\b(not\s+applied|cannot\s+be\s+applied|could\s+not\s+apply|unable\s+to\s+apply|limit|quota|error|fail(?:ed|ure)?|expired|rejected|unsuccessful|incomplete|filters?\s+applied)\b/i;
    for (const node of toastNodes) {
      if (node.closest('#job_desc, [class*="job-desc" i], [class*="simjobs" i]')) continue;
      if (isElementVisible(node) && !drawerHasPendingQuestions) {
        const nodeText = (node.textContent || '').trim();
        if (toastNegativeRegex.test(nodeText)) continue;
        if (successRegex.test(nodeText) || /^applied(?:\s+to\b|\s*!)?$/i.test(nodeText)) {
          return true;
        }
      }
    }

    if (!drawerHasPendingQuestions) {
      const botMsgs = document.querySelectorAll('.chatbot_MessageContainer .botMsg, .chatbot_MessageContainer [class*="bot-msg" i]');
      for (const msg of botMsgs) {
        if (isElementVisible(msg) && successRegex.test(msg.textContent || '')) {
          return true;
        }
      }
    }

    return false;
  }

  // Check for genuine active visible CAPTCHA challenge
  function checkCaptcha() {
    // 1. Check for active Google reCAPTCHA challenge modal (the interactive image puzzle bframe)
    const bframe = document.querySelector('iframe[src*="recaptcha/api2/bframe"], iframe[title*="recaptcha challenge" i]');
    if (bframe && bframe.offsetWidth > 50 && bframe.offsetHeight > 50) {
      try {
        const style = window.getComputedStyle(bframe);
        if (style.visibility !== 'hidden' && style.display !== 'none' && parseFloat(style.opacity || '1') > 0) {
          return true;
        }
      } catch (_) {}
    }

    // 2. Check for interactive reCAPTCHA checkbox (excluding invisible badges)
    const anchor = document.querySelector('iframe[src*="recaptcha/api2/anchor" i], iframe[title*="reCAPTCHA" i]');
    if (anchor && !anchor.closest('.grecaptcha-badge')) {
      if (anchor.offsetWidth > 100 && anchor.offsetHeight > 40) {
        if (anchor.getAttribute('aria-checked') !== 'true') {
          try {
            const style = window.getComputedStyle(anchor);
            if (style.visibility !== 'hidden' && style.display !== 'none') {
              return true;
            }
          } catch (_) {}
        }
      }
    }

    // 3. Check for Cloudflare Turnstile / Geetest visible challenge
    const cfTurnstile = document.querySelector('.cf-turnstile:not([style*="display: none"]), iframe[src*="challenges.cloudflare.com"]');
    if (cfTurnstile && cfTurnstile.offsetWidth > 50) {
      return true;
    }

    // 4. Check for explicit verification text inside the active application container ONLY (not page footer)
    const container = getActiveContainer();
    if (container && container !== document.body) {
      const containerText = (container.innerText || '').toLowerCase();
      if (
        containerText.includes("i'm not a robot") ||
        containerText.includes("please verify that you are human") ||
        containerText.includes("complete the security check") ||
        containerText.includes("security verification required")
      ) {
        return true;
      }
    }

    return false;
  }

  // Close drawer or modal
  function closeModal(containerArg) {
    const scope = containerArg || getActiveContainer() || document;
    const closeBtn = scope.querySelector('.crossIcon, .drawer-close, button.close, [aria-label="Close"], .icon-close, [class*="close-btn"], .naukicon.cross, i.cross');
    if (closeBtn) {
      triggerHumanClick(closeBtn);
    }
  }

  // Automatically learn from manual user inputs so future jobs answer automatically
  function attachManualAnswerLearning() {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !document.addEventListener || window._naukriLearningAttached) return;
    window._naukriLearningAttached = true;

    document.addEventListener('change', async (e) => {
      if (isBotFilling) return;
      const target = e.target;
      if (!target || !target.closest) return;
      const drawer = target.closest(CONTAINER_SELECTORS.join(', '));
      if (!drawer || drawer.dataset.naukriAutoLearnAttached) return;

      const qContainer = target.closest('.question-container, div[class*="question" i], div[class*="field" i], li, fieldset');
      if (!qContainer) return;

      const labelEl = qContainer.querySelector('label, [class*="label" i], [class*="title" i], [class*="heading" i], legend, p, span');
      const qText = labelEl ? (labelEl.textContent || '').trim() : (target.getAttribute('aria-label') || target.placeholder || '');
      if (!qText) return;

      let answer = '';
      if (target.type === 'radio' || target.type === 'checkbox') {
        const optionLabel = target.closest('label') || target.parentElement;
        answer = (optionLabel ? optionLabel.textContent : target.value || '').trim();
      } else if (target.tagName && target.tagName.toLowerCase() === 'select') {
        answer = target.options[target.selectedIndex]?.text || target.value;
      } else {
        answer = target.value;
      }

      if (qText && answer) {
        try {
          const { userProfile } = await chrome.storage.local.get('userProfile');
          if (userProfile) {
            autoSaveLearnedQA(qText, answer, userProfile);
          }
        } catch (_) {}
      }
    }, true);
  }

  attachManualAnswerLearning();

  const NaukriFormFiller = {
    getActiveContainer,
    fillCurrentStep,
    advanceOrSubmit,
    hasUnansweredQuestions,
    isApplicationSubmitted,
    checkCaptcha,
    closeModal,
    triggerHumanClick,
    handleScreeningChoices,
    evaluateBestChoice,
    handleCustomDropdowns,
    handleChatbotStep,
    getChatbotState,
    autoSaveLearnedQA
  };

  if (typeof window !== 'undefined') {
    window.NaukriFormFiller = NaukriFormFiller;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NaukriFormFiller;
  }
})();
