/**
 * Naukri Automated Job Application - Matcher & Heuristics Engine
 * High-speed fuzzy screening Q&A matcher, multi-tier filter rules,
 * recruiter contact extractor (Phone, Gmail, Email), experience and salary parser.
 */

(function () {
  const STOPWORDS = new Set([
    'what', 'your', 'with', 'have', 'from', 'this', 'that', 'rate',
    'how', 'are', 'you', 'the', 'for', 'any', 'please', 'mention',
    'select', 'enter', 'give', 'tell', 'us', 'specify', 'do', 'does'
  ]);

  function escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Normalize unicode dashes (e.g. – — −)
  function normalizeText(str) {
    if (!str) return '';
    return String(str)
      .replace(/[\u2010-\u2015\u2212\u2013\u2014]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ============================================================================
  // 1. RECRUITER CONTACT EXTRACTOR (Phone, Mobile, Gmail, Corporate Email)
  // ============================================================================
  function extractRecruiterContact(text) {
    if (!text || typeof text !== 'string') {
      return { hasContact: false, emails: [], phones: [], primaryEmail: null, primaryPhone: null, isGmail: false, summary: '' };
    }

    const clean = normalizeText(text);

    // 1. Extract Email addresses (trim jammed non-domain words like ".workwhatsapp" or ".solutionswhatsapp")
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    const rawEmails = clean.match(emailRegex) || [];
    const jammedTldRegex = /^([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:co\.in|co\.uk|com|in|org|net|edu|gov|io|ai|co|work|tech|info|biz|me|us|uk|solutions|digital|consulting|services|online|site|cloud|agency|global|dev|xyz))(?:whatsapp|contact|call|apply|hr|email|phone|send|resume|now|here).*$/i;
    // Filter out common false positives (e.g. image filenames, sdk examples)
    const ignoredEmailDomains = ['example.com', 'sample.com', 'domain.com', 'email.com', 'naukri.com', 'infoedge.in'];
    const emails = Array.from(new Set(rawEmails.map(e => {
      const lower = e.trim().toLowerCase();
      const jammed = lower.match(jammedTldRegex);
      return jammed ? jammed[1] : lower;
    }))).filter(e => {
      const domain = e.split('@')[1];
      return domain && !ignoredEmailDomains.includes(domain) && !e.endsWith('.png') && !e.endsWith('.jpg');
    });

    // 2. Extract Indian mobile numbers and contact phone numbers (ignore Job/Req/Ref IDs)
    const phoneMatches = [];
    const nonPhonePrefixRe = /\b(?:job\s*id|req(?:uisition)?\s*id|ref(?:erence)?\s*(?:id|no|number)?|order\s*(?:id|no)?|ticket\s*(?:id|no)?|id|code|pin|zip|ctc|salary|emp(?:loyee)?\s*id)\s*[:#\-]?\s*$/i;

    const recordIfNotId = (digits, matchIndex) => {
      const prefixSlice = clean.slice(Math.max(0, matchIndex - 24), matchIndex);
      if (nonPhonePrefixRe.test(prefixSlice)) return;
      if (digits.length === 10 && /^[6-9]/.test(digits)) {
        phoneMatches.push(digits);
      }
    };

    // Contextual patterns (call, contact, whatsapp, reach, mobile, ph, hr)
    const contextPhoneRegex = /(?:whatsapp|wa\.me|contact|call|reach|phone|ph|mobile|hr|hiring manager|send resume to)?\s*[:\-]?\s*(?:\+91[\-\s]?)?([6-9]\d{4}[\-\s]?\d{5}|[6-9]\d{9})\b/gi;
    let match;
    while ((match = contextPhoneRegex.exec(clean)) !== null) {
      if (match[1]) {
        const rawDigits = match[1].replace(/[\-\s]/g, '');
        recordIfNotId(rawDigits, match.index);
      }
    }

    // Direct standalone 10-digit Indian mobile regex
    const mobileRegex = /(?:\+?91[\-\s]?)?\b([6-9]\d{9})\b/g;
    while ((match = mobileRegex.exec(clean)) !== null) {
      if (match[1]) {
        recordIfNotId(match[1], match.index);
      }
    }

    const phones = Array.from(new Set(phoneMatches));
    const isGmail = emails.some(e => e.endsWith('@gmail.com'));
    const hasContact = emails.length > 0 || phones.length > 0;

    const primaryEmail = emails[0] || null;
    const primaryPhone = phones[0] || null;

    let summaryParts = [];
    if (primaryEmail) summaryParts.push(primaryEmail);
    if (primaryPhone) summaryParts.push(`+91 ${primaryPhone}`);
    const summary = summaryParts.join(' | ');

    return {
      hasContact,
      emails,
      phones,
      primaryEmail,
      primaryPhone,
      isGmail,
      summary
    };
  }

  // ============================================================================
  // 2. FUZZY SCREENING Q&A MATCHER & NORMALIZERS
  // ============================================================================
  // Check whether a question explicitly asks about experience in a specific tool/skill
  // rather than total/overall work experience.
  function isSkillSpecificExperienceQuestion(cleanLabel) {
    const m = cleanLabel.match(/\bexperience\b(?:\s+[a-z0-9]+){0,4}?\s+\b(?:in|with|on|using)\s+([a-z0-9]+)/i);
    if (!m || !m[1]) return false;
    const genericTargets = new Set([
      'total', 'overall', 'relevant', 'work', 'industry', 'corporate',
      'field', 'domain', 'years', 'months', 'this', 'similar', 'the', 'your', 'current'
    ]);
    return !genericTargets.has(m[1].toLowerCase());
  }

  function isGenericExperienceKey(key) {
    return key === 'total experience' || key === 'years of experience' || key === 'overall experience' || key === 'experience';
  }

  function findScreeningAnswer(labelText, screeningBank) {
    if (!labelText || !Array.isArray(screeningBank)) return null;

    const cleanLabel = labelText.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanLabel) return null;

    const skillSpecificExp = isSkillSpecificExperienceQuestion(cleanLabel);
    let bestMatch = null;

    for (const item of screeningBank) {
      if (!item.keywords || item.answer === undefined || item.answer === null || item.answer === '') continue;
      const rawKeys = item.keywords.toLowerCase().split(/[,/|]/).map(k => k.trim());

      for (const rawKey of rawKeys) {
        const key = rawKey.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!key) continue;

        // Do not let generic "years of experience" override skill-specific questions like "experience in Snowflake"
        if (skillSpecificExp && isGenericExperienceKey(key)) {
          continue;
        }

        let score = 0;

        // Strategy 1: Exact or word-bounded phrase containment
        if (cleanLabel === key) {
          score = 1.0;
        } else if (key.length <= 4) {
          const boundaryRegex = new RegExp(`\\b${escapeRegex(key)}\\b`, 'i');
          if (boundaryRegex.test(cleanLabel)) {
            score = 0.95 + Math.min(0.04, key.length * 0.005);
          }
        } else if (new RegExp(`\\b${escapeRegex(key)}\\b`, 'i').test(cleanLabel)) {
          score = 0.95 + Math.min(0.04, key.length * 0.001);
        } else if (
          (cleanLabel.split(' ').length >= 2 || /^(?:city|location|ctc|salary|degree|notice|email|phone|mobile|gender)$/.test(cleanLabel)) &&
          new RegExp(`\\b${escapeRegex(cleanLabel)}\\b`, 'i').test(key)
        ) {
          score = 0.92;
        }

        // Strategy 2: Multi-Token Overlap
        if (score === 0) {
          const keyTokens = key.split(' ').filter(t => t.length > 2 && !STOPWORDS.has(t));
          if (keyTokens.length > 0 && keyTokens.every(tok => new RegExp(`\\b${escapeRegex(tok)}\\b`, 'i').test(cleanLabel))) {
            score = 0.90 + Math.min(0.03, keyTokens.length * 0.005);
          }
        }

        if (score > 0 && (!bestMatch || score > bestMatch.confidence)) {
          bestMatch = { answer: item.answer, confidence: score, matchedKey: key };
        }
      }
    }

    return bestMatch;
  }

  function normalizeDegreeCategory(str) {
    if (!str) return null;
    const clean = String(str).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();

    if (/\b(master|masters|m\s*tech|mtech|mca|mba|ms|postgraduate)\b/i.test(clean)) return 'master';
    if (/\b(doctorate|ph\s*d|phd)\b/i.test(clean)) return 'doctorate';
    if (/\b(bachelor|bachelors|b\s*tech|btech|bca|b\s*e|be|bsc|bcom|graduation|graduate)\b/i.test(clean)) return 'bachelor';
    if (/\b(12th|10th|high\s*school|diploma|secondary)\b/i.test(clean)) return 'highschool';
    return null;
  }

  function normalizeNoticePeriod(str) {
    if (!str) return null;
    const clean = String(str).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();

    if (/\b(immediate|immediately|available\s*now|serving\s*notice|0\s*days?)\b/i.test(clean)) return 'immediate';
    if (/\b(15\s*days?|2\s*weeks?)\b/i.test(clean)) return '15days';
    if (/\b(30\s*days?|1\s*months?|4\s*weeks?)\b/i.test(clean)) return '30days';
    if (/\b(60\s*days?|2\s*months?)\b/i.test(clean)) return '60days';
    if (/\b(90\s*days?|3\s*months?)\b/i.test(clean)) return '90days';
    return null;
  }

  // ============================================================================
  // 3. MULTI-TIER HEURISTIC FILTERS
  // ============================================================================

  // AI Gig, Micro-Task & Annotation Spam Shield
  const SPAM_COMPANIES = [
    'crossing hurdles', 'outlier', 'remotasks', 'dataannotation', 'alignerr',
    'mindrift', 'oneforma', 'invisible technologies', 'appen', 'telus international',
    'welocalize', 'clickworker', 'toloka'
  ];

  const GIG_TITLE_KEYWORDS = [
    'annotator', 'annotation', 'data annotator', 'data reviewer', 'ai reviewer',
    'content reviewer', 'data labeler', 'data labeling', 'ai trainer', 'model trainer',
    'data trainer', 'rlhf', 'prompt evaluator', 'ai evaluator', 'transcriptionist',
    'data entry', 'form filling', 'crowdworker', 'micro task', 'microtask'
  ];

  function isAiGigSpam(title = '', company = '', text = '') {
    const tLower = String(title || '').toLowerCase();
    const cLower = String(company || '').toLowerCase();
    const full = `${title} ${text}`.toLowerCase();

    // Check spam companies with word boundaries (so "appen" does not flag "Appenings")
    if (SPAM_COMPANIES.some(sc => {
      const re = new RegExp(`\\b${escapeRegex(sc)}\\b`, 'i');
      return re.test(cLower) || re.test(tLower);
    })) {
      return { isSpam: true, reason: 'Known AI annotation/gig platform' };
    }

    // Check gig titles (exclude corporate training roles from "data trainer")
    const isCorporateTrainer = /\bcorporate\b/i.test(tLower) && /\bdata\s+trainer\b/i.test(tLower);
    if (!isCorporateTrainer && GIG_TITLE_KEYWORDS.some(k => new RegExp(`\\b${escapeRegex(k)}\\b`, 'i').test(tLower))) {
      return { isSpam: true, reason: 'AI annotation/gig job title' };
    }

    // Also detect explicit gig/annotation roles mentioned in job description
    if (/\b(ai\s+evaluator|prompt\s+evaluator|rlhf|micro[\s\-]?task(?:ing)?|crowdworker|data\s+annotator|data\s+labeling|model\s+trainer)\b/i.test(full)) {
      return { isSpam: true, reason: 'AI annotation/gig description' };
    }

    // Check hourly dollar rate in Indian job postings
    if (/\$\s*\d+(?:\.\d+)?\s*(?:\/|\s*per\s*)h(?:ou)?r/i.test(full)) {
      return { isSpam: true, reason: 'Hourly USD rate gig posting' };
    }

    return { isSpam: false };
  }

  const SHORT_ROLE_TOKENS = new Set(['qa', 'ui', 'ux', 'hr', 'ai', 'ml', 'bi', 'it', 'ca', 'cs']);
  const GENERIC_TITLE_MODIFIERS = new Set([
    'junior', 'jr', 'senior', 'sr', 'lead', 'principal', 'associate', 'assistant',
    'trainee', 'fresher', 'entry', 'level', 'executive', 'officer', 'manager',
    'specialist', 'coordinator', 'consultant', 'staff', 'operator', 'representative',
    'jobs', 'job', 'role', 'opening', 'openings', 'hiring', 'intern', 'internship'
  ]);
  const NON_IT_ENG_RE = /\b(landscape|civil|structural|mechanical|electrical|hvac|piping|estimation|cad\s*drafting|drafting|industrial|chemical|marine|textile|biomedical|embedded|pcb|hardware)\b/i;
  const UNRELATED_ANALYST_DOMAINS_RE = /\b(seo|sem|smm|ppc|tax|taxation|gst|transfer\s*pricing|payroll|compliances?|aml|kyc|kyb|conflicts|compensation(?:\s*(?:&|and)\s*benefits)?|c\s*&\s*b|benefits\s+analys\w*|network|noc|soc|cyber\s*security|cybersecurity|infosec|information\s*security|servicenow|service\s*now|sap|oracle|erp|ar\s+analys\w*|ap\s+analys\w*|accounts\s*payable|accounts\s*receivable|order\s*to\s*cash|o2c|r2r|p2p|ptp|rcm|hospital\s*billing|medical\s*billing|clinical|pharma|hplc|gc-ms|wet\s*lab|qc\s*chemist|lab\s*chemist|microbiology|production\s*support|application\s*support|service\s*desk|help\s*desk|helpdesk|voice\s*process|chat\s*process|bpo|tele\s*call\w*|telecall\w*|staffing|talent\s*acquisition|recruiter|recruitment|hr|human\s*resource|content\s*analys\w*|cultural\s*intelligence|actuarial|claims|equity\s*research|treasury|underwriting|internal\s*audit|procurement|sourcing|sustainability|sustainable\s*operations|gis|vibration|legal|collections?|devops|terraform|kubernetes|aws\s+config\w*)\b/i;

  function checkSingleRoleTitleRelevance(jobTitle, singleRole) {
    const title = String(jobTitle || '').toLowerCase().replace(/[_/]+/g, ' ');
    const target = singleRole.toLowerCase().trim();
    if (!target) return true;

    // 1. Role family: Analyst / Analytics / BI / MIS
    if (/\b(analyst|analytics|mis|bi|business intelligence)\b/i.test(target)) {
      if (/\b(hplc|gc-ms|wet\s*lab|qc\s*chemist|lab\s*chemist|microbiology)\b/i.test(title) && !/\b(hplc|chemist|lab|microbiology)\b/i.test(target)) {
        return false;
      }

      // If the target specifies a domain (e.g. "Data Analyst", "BI Analyst", "MIS Analyst", "Business Analyst"),
      // reject specialized analysts/roles in completely unrelated domains (SEO, Tax, Payroll, AML/KYC, Network, Support, Voice, HR, DevOps, etc.)
      const targetDomainSpecific = /\b(data|bi|business\s*intelligence|mis|business|product|financial|finance|marketing|pricing|operations|ops|risk|fraud|research|reporting|analytics)\b/i.test(target);
      if (targetDomainSpecific && UNRELATED_ANALYST_DOMAINS_RE.test(title) && !UNRELATED_ANALYST_DOMAINS_RE.test(target)) {
        return false;
      }

      // For explicit Data / BI / MIS targets, require BOTH a data/BI/MIS/analytics signal AND an analyst/BI/MIS/science role
      // (so generic DevOps/Cloud postings mentioning "data" or "SQL" don't slip through)
      if (/\b(data|bi|business\s*intelligence|mis)\b/i.test(target)) {
        const titleForRoleCheck = title.replace(/\bpower\s*bi\b/gi, 'powerbi');
        const hasAnalystRoleWord = /\b(analys\w*|analytic\w*|bi|business\s*intelligence|mis|reporting|insights|data\s*scien\w*|decision\s*scien\w*|statistician)\b/i.test(titleForRoleCheck);
        const hasDataDomainMatch = hasAnalystRoleWord && /\b(data|bi|business\s*intelligence|mis|analytics|analytic|reporting|insights|dashboard|sql|power\s*bi|powerbi|tableau|etl|database|business\s*analyst|product\s*analyst|decision\s*scien\w*|data\s*scien\w*)\b/i.test(title);
        const isBareGenericAnalyst = /^(?:junior|jr\.?|associate|trainee|fresher|entry[\s-]*level|level\s*1|senior|sr\.?)?\s*analyst(?:\s*(?:i|ii|1|2))?$/i.test(title.trim());
        return hasDataDomainMatch || isBareGenericAnalyst;
      }

      if (/\b(analyst|analytics|analysis|bi|business intelligence|mis|data scien\w*)\b/i.test(title)) {
        return true;
      }
      return /\b(reporting\s*(?:&|and)\s*insights|(?:data|business|mis|bi|financial|product)\s+(?:reporting|insights)|(?:reporting|insights)\s+(?:analyst|associate|specialist|executive|lead|manager))\b/i.test(title);
    }

    // 2. Role family: QA / Testing
    if (/\b(qa|tester|testing|quality assurance|sdet)\b/i.test(target)) {
      return /\b(qa|tester|testing|test engineer|quality assurance|sdet|automation\s+(?:engineer|qa|tester))\b/i.test(title);
    }

    // 3. Role family: Software / Developer / Engineer / Architect / DevOps
    if (/\b(developer|engineer|software|programmer|sde|frontend|backend|fullstack|full\s*stack|architect|devops)\b/i.test(target)) {
      if (!NON_IT_ENG_RE.test(target) && NON_IT_ENG_RE.test(title)) {
        return false;
      }

      const roleWordRe = /\b(developer|engineer|software|programmer|sde|frontend|backend|fullstack|full\s*stack|web|devops|architect)\b/i;
      if (!roleWordRe.test(title)) {
        return false;
      }

      const genericDevWords = new Set(['developer', 'engineer', 'software', 'programmer', 'sde', 'architect']);
      const specTokens = target
        .split(/[\s/+-]+/)
        .map(t => t.replace(/[^a-z0-9]/g, ''))
        .filter(t => (t.length > 2 || SHORT_ROLE_TOKENS.has(t)) && !STOPWORDS.has(t) && !GENERIC_TITLE_MODIFIERS.has(t) && !genericDevWords.has(t));

      if (specTokens.length === 0) {
        return true;
      }

      if (specTokens.some(t => ['data', 'etl', 'bi', 'sql', 'database', 'analytics', 'powerbi', 'tableau'].includes(t))) {
        return /\b(data|etl|bi|sql|database|analytics|warehouse|pipeline|snowflake|spark|hadoop|tableau|power\s*bi|python)\b/i.test(title);
      }

      return specTokens.some(t => new RegExp(`\\b${escapeRegex(t)}\\b`, 'i').test(title));
    }

    // 4. Data Science family (avoid bare "data" matching "Data Entry Executive")
    if (/\bdata\s*scien\w*\b/i.test(target)) {
      return /\b(data\s*scien\w*|machine\s*learning|ml\s*engineer|ai\s*\/?\s*ml|analytics)\b/i.test(title);
    }

    // 5. Generic token overlap keeping valid 2-letter role acronyms, ignoring generic modifiers when domain words exist
    const allTokens = target
      .split(/[\s/+-]+/)
      .map(t => t.replace(/[^a-z0-9]/g, ''))
      .filter(t => (t.length > 2 || SHORT_ROLE_TOKENS.has(t)) && !STOPWORDS.has(t));
    if (allTokens.length === 0) return true;

    const coreTokens = allTokens.filter(t => !GENERIC_TITLE_MODIFIERS.has(t));
    const tokens = coreTokens.length > 0 ? coreTokens : allTokens;

    if (tokens.length >= 2) {
      return tokens.every(t => new RegExp(`\\b${escapeRegex(t)}\\b`, 'i').test(title));
    }
    return new RegExp(`\\b${escapeRegex(tokens[0])}\\b`, 'i').test(title);
  }

  // Strict Job Title Relevance Filter (supports comma/semicolon multi-role queues)
  function checkTitleRelevance(jobTitle, targetQuery) {
    if (!targetQuery || !jobTitle) return true;
    const title = jobTitle.toLowerCase();
    const roles = String(targetQuery)
      .split(/[,;]/)
      .map(r => r.trim())
      .filter(Boolean);

    if (roles.length === 0) return true;
    return roles.some(role => checkSingleRoleTitleRelevance(title, role));
  }

  // Negative Keywords Blacklist (Flexible separators, DOM-glued camel/digit splits, stems/plurals, strict boundaries)
  function findBlacklistedKeyword(text, blacklistStr) {
    if (!text || !blacklistStr) return null;
    const rawNorm = normalizeText(text);
    const normalized = rawNorm.toLowerCase();
    // Split DOM-glued tokens like "ExperienceBPOrole" -> "Experience BPO role", "1yrNight Shift" -> "1 yr Night Shift"
    const boundarySplit = rawNorm
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/(\d)([A-Za-z])/g, '$1 $2')
      .replace(/([A-Za-z])(\d)/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .toLowerCase()
      .trim();

    const tokens = String(blacklistStr)
      .split(/[,;\n]/)
      .map(t => normalizeText(t).toLowerCase())
      .filter(t => t.length > 0);

    for (const token of tokens) {
      let regex;
      if (/^intern(?:s|ships?)?$/.test(token)) {
        regex = /\b(?:intern|interns|internship|internships)\b/i;
      } else if (/^(?:teach|teaching|teachers?)$/.test(token)) {
        regex = /\b(?:teaching|teacher|teachers)\b/i;
      } else if (/^facult(?:y|ies)$/.test(token)) {
        regex = /\b(?:faculty|faculties)\b/i;
      } else if (/^tele[\s\-]?call(?:er|ers|ing)?$/.test(token)) {
        regex = /\btele[\s\-]?call(?:er|ers|ing)?\b/i;
      } else {
        const rawWords = token.split(/[\s\-/]+/).filter(Boolean);
        if (rawWords.length === 0) continue;

        // Allow singular/plural match even if user typed plural like "night shifts" or short acronyms like "bpo" -> "bpos"
        const words = rawWords.map((w, idx) => {
          const isLast = idx === rawWords.length - 1;
          if (!isLast) return escapeRegex(w);
          const cleanAlpha = w.replace(/[^a-z0-9]/g, '');
          if (w.length >= 5 && /s$/i.test(w) && !/(?:ss|us|is|ics|ops|mis|saas|ias|as|process|business)$/i.test(w)) {
            return `${escapeRegex(w.slice(0, -1))}s?`;
          }
          if (cleanAlpha.length >= 3 && !/(?:s|ed|ing)$/i.test(w)) {
            return `${escapeRegex(w)}s?`;
          }
          return escapeRegex(w);
        });

        // For multi-word phrases >= 6 chars, also match concatenated words like "nightshift" or "voiceprocess"
        const totalLetters = rawWords.join('').replace(/[^a-z0-9]/g, '').length;
        const joiner = (rawWords.length >= 2 && totalLetters >= 6) ? '[\\s\\-/]*' : '[\\s\\-/]+';
        const body = words.join(joiner);
        regex = new RegExp(`(?:^|[^a-z0-9])${body}(?=$|[^a-z0-9])`, 'i');
      }
      if (regex.test(normalized) || regex.test(boundarySplit)) {
        return token;
      }
      // Match uppercase acronyms glued to lowercase DOM neighbors (e.g. "ExperienceBPOrole")
      if (/^[a-z]{3,6}$/.test(token)) {
        const acroRe = new RegExp(`(?:^|[^A-Z])${escapeRegex(token.toUpperCase())}(?![A-Z])`);
        if (acroRe.test(rawNorm)) return token;
      }
    }
    return null;
  }

  function isBlacklisted(text, blacklistStr) {
    return Boolean(findBlacklistedKeyword(text, blacklistStr));
  }

  // Blocked Companies / Consultancies Filter (Boundary-safe for short names, space/suffix tolerant for firms)
  function isCompanyBlocked(companyName, blockedStr) {
    if (!companyName || !blockedStr) return false;

    const cleanCompany = normalizeText(companyName)
      .toLowerCase()
      .replace(/[.,&()'"/\\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanCompany) return false;
    const compactCompany = cleanCompany.replace(/\s+/g, '');

    const blockedList = String(blockedStr)
      .split(/[,;\n]/)
      .map(b => normalizeText(b).toLowerCase().replace(/[.,&()'"/\\-]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(b => b.length > 0);

    const legalSuffixRe = /(?:\s+(?:pvt|private|ltd|limited|inc|llp|llc|corp|corporation|services|solutions|consulting|consultancy|technologies|technology|india|group))+$/g;

    return blockedList.some((b) => {
      const compactB = b.replace(/\s+/g, '');
      if (compactB.length <= 4) {
        // Short tokens (e.g. "EY", "TCS", "HR") require word boundaries so "ey" does not block "Honeywell"
        const words = b.split(' ').filter(Boolean).map(escapeRegex).join('[\\s\\-.]*');
        return new RegExp(`(?:^|[^a-z0-9])${words}(?=$|[^a-z0-9])`, 'i').test(cleanCompany);
      }

      if (cleanCompany.includes(b) || compactCompany.includes(compactB)) {
        return true;
      }

      const coreB = b.replace(legalSuffixRe, '').trim();
      const coreCompactB = coreB.replace(/\s+/g, '');
      if (coreB && coreB !== b && coreCompactB.length >= 5) {
        const coreWords = coreB.split(' ').filter(Boolean).map(escapeRegex).join('\\s+');
        return new RegExp(`(?:^|[^a-z0-9])${coreWords}(?=$|[^a-z0-9])`, 'i').test(cleanCompany) ||
               compactCompany.includes(coreCompactB);
      }

      return false;
    });
  }

  // Strict Location Filter & Regional Aliases (supports comma-separated multi-city targets)
  function checkSingleTargetLocation(loc, singleTarget) {
    const target = singleTarget.toLowerCase().trim();
    if (!target) return false;

    if (target === 'india' || target === 'all india' || target.includes('all india')) {
      return true;
    }
    if (target.includes('remote') && (loc.includes('remote') || loc.includes('work from home') || loc.includes('wfh'))) {
      return true;
    }

    const ncrAliases = ['delhi', 'new delhi', 'ncr', 'gurgaon', 'gurugram', 'noida', 'greater noida', 'faridabad', 'ghaziabad'];
    if (ncrAliases.some(alias => target.includes(alias))) {
      return ncrAliases.some(alias => loc.includes(alias)) || loc.includes('remote');
    }
    if (target.includes('bangalore') || target.includes('bengaluru')) {
      return loc.includes('bangalore') || loc.includes('bengaluru') || loc.includes('remote');
    }
    if (target.includes('mumbai') || target.includes('navi mumbai') || target.includes('thane')) {
      return loc.includes('mumbai') || loc.includes('navi mumbai') || loc.includes('thane') || loc.includes('remote');
    }
    if (target.includes('hyderabad') || target.includes('secunderabad')) {
      return loc.includes('hyderabad') || loc.includes('secunderabad') || loc.includes('remote');
    }

    const stateNames = new Set([
      'karnataka', 'maharashtra', 'telangana', 'tamil', 'nadu', 'uttar', 'pradesh',
      'haryana', 'west', 'bengal', 'gujarat', 'rajasthan', 'kerala', 'punjab',
      'madhya', 'andhra', 'odisha', 'bihar', 'jharkhand', 'assam', 'chhattisgarh',
      'uttarakhand', 'himachal', 'goa', 'india'
    ]);
    const cleanTargetTokens = target
      .split(/[\s,]+/)
      .map(t => t.trim())
      .filter(t => t.length > 2 && !stateNames.has(t));
    if (cleanTargetTokens.length === 0) return false;
    return cleanTargetTokens.some(t => loc.includes(t)) || loc.includes('remote') || loc.includes('work from home');
  }

  function checkLocationMatch(jobLocation, targetLocation) {
    if (!targetLocation) return true;
    const loc = (jobLocation || '').toLowerCase().trim();
    const stateOnly = new Set([
      'karnataka', 'maharashtra', 'telangana', 'tamil nadu', 'uttar pradesh',
      'haryana', 'west bengal', 'gujarat', 'rajasthan', 'kerala', 'punjab',
      'madhya pradesh', 'andhra pradesh', 'odisha', 'bihar', 'jharkhand',
      'assam', 'chhattisgarh', 'uttarakhand', 'himachal pradesh', 'goa'
    ]);
    const targets = String(targetLocation)
      .split(/[,;]/)
      .map(t => t.trim())
      .filter(t => t.length > 0 && !stateOnly.has(t.toLowerCase()));
    if (targets.length === 0) return true;
    return targets.some(t => checkSingleTargetLocation(loc, t));
  }

  // ============================================================================
  // 4. EXPERIENCE REQUIREMENT PARSER
  // ============================================================================
  function extractExperienceRangeFromText(text, allowFresherWords = true) {
    if (!text) return null;
    // Drop non-requirement phrases about company age / history so "10 years old firm" is not treated as candidate exp
    const clean = normalizeText(text)
      .toLowerCase()
      .replace(/\b\d+(?:\.\d+)?\s*\+?\s*(?:years?|yrs?)\s+(?:old|of\s+excellence|in\s+business|of\s+history|of\s+legacy|serving|since|established)\b/g, ' ');

    const expPatterns = [
      /(?:experience|exp)\s*(?:required|needed|mandatory)?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(?:to|-|\+)?\s*(\d+(?:\.\d+)?)?\s*(?:years?|yrs?)/i,
      /(?:exp(?:erience)?\s+in\s+[^.,;\n]{1,40}?\brange\s+)(\d+(?:\.\d+)?)(?:\s*(?:to|-)\s*(\d+(?:\.\d+)?))?\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:relevant\s+)?experience)?/i,
      /(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:relevant\s+)?experience)?/i,
      /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|total\s+|hands[\s\-]?on\s+)?(?:experience|work)/i,
      /(?:minimum|min\.?|at\s+least|must\s+have|requires?|with)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\b/i,
      /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*yrs/i,
      /(\d+(?:\.\d+)?)\s*yrs/i
    ];

    let bestRange = null;
    for (const pat of expPatterns) {
      const match = clean.match(pat);
      if (match && match[1]) {
        const min = parseFloat(match[1]);
        const max = match[2] ? parseFloat(match[2]) : min;
        if (!isNaN(min) && min >= 0 && min <= 30) {
          bestRange = { min, max: (!isNaN(max) && max >= min && max <= 30) ? max : min };
          break;
        }
      }
    }
    if (bestRange) return bestRange;

    if (allowFresherWords && /\b(fresher|entry level|intern|trainee|no experience required|freshers(?:\s+are)?\s+welcome)\b/i.test(clean)) {
      return { min: 0, max: 0 };
    }

    return null;
  }

  function extractMinExperienceFromText(text, allowFresherWords = true) {
    const r = extractExperienceRangeFromText(text, allowFresherWords);
    return r ? r.min : null;
  }

  function parseExperienceRequirement(title = '', description = '', badge = '', highlights = '') {
    // 1. Authoritative Naukri badge (e.g. "1-6 Yrs", "2-7 Yrs", "0-5 Yrs")
    const badgeRange = extractExperienceRangeFromText(badge, true);
    if (badgeRange !== null) {
      let effectiveMin = badgeRange.min;

      // Always respect explicit higher requirements stated in Naukri's "Job highlights" bullets
      // (e.g. badge "2-7 years" with highlight "3+ years in Compensation", or "1-6 years" with "2+ years in law firm")
      if (highlights) {
        const hlExplicit = extractExperienceRangeFromText(highlights, false);
        if (hlExplicit && hlExplicit.min > effectiveMin) {
          effectiveMin = hlExplicit.min;
        }
      }

      // For wide badge spans (e.g. "0-5", "1-6", "2-7", "1-3"), also honor explicit higher JD minimums within the badge cap
      if (description && (badgeRange.max - badgeRange.min >= 2 || badgeRange.max >= 3)) {
        const descExplicit = extractExperienceRangeFromText(description, false);
        if (descExplicit && descExplicit.min > effectiveMin && descExplicit.min <= badgeRange.max) {
          effectiveMin = descExplicit.min;
        }
      }

      return effectiveMin;
    }

    // 2. Job title explicit years or fresher hints
    const titleExp = extractMinExperienceFromText(title, true);
    if (titleExp !== null) return titleExp;

    // 3. Job highlights (higher priority than generic description prose)
    if (highlights) {
      const hlExplicitExp = extractMinExperienceFromText(highlights, false);
      if (hlExplicitExp !== null) return hlExplicitExp;
    }

    // 4. Description explicit experience patterns (prefer explicit numbers over "intern"/"fresher" mention)
    const descExplicitExp = extractMinExperienceFromText(description, false);
    if (descExplicitExp !== null) return descExplicitExp;

    const descFresherExp = extractMinExperienceFromText(`${highlights}\n${description}`, true);
    if (descFresherExp !== null) return descFresherExp;

    // 5. Senior role title hints
    if (/\b(senior|sr\.|lead|manager|principal|architect|director|head of)\b/i.test(title)) {
      if (!/\b(executive|assistant|junior|jr\.|trainee|associate)\b/i.test(title)) {
        return 4;
      }
    }

    return null; // Unlisted
  }

  // ============================================================================
  // 5. SALARY PARSER (INR, LPA, Cr, P.A., Hybrid & Monthly)
  // ============================================================================
  function parseMonthlySalary(salaryStr) {
    if (!salaryStr || typeof salaryStr !== 'string') return null;
    const lower = normalizeText(salaryStr).toLowerCase().replace(/,/g, '');

    if (/\b(not disclosed|undisclosed|negotiable|as per industry|best in industry|competitive)\b/i.test(lower)) {
      return null;
    }

    // Respect negations like "no unpaid internship"
    if (/\bunpaid\b/i.test(lower) && !/\b(?:no|not)\s+unpaid\b/i.test(lower)) {
      return { minMonthly: 0, maxMonthly: 0, isLpa: false };
    }

    // Strip parenthetical add-ons/bonuses, percentages, years, and PF/bond notes before scanning numbers
    const core = lower
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\+\s*\d+(?:\.\d+)?\s*%[^\n,;+]*/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*%/g, ' ')
      .replace(/\b(?:19|20)\d{2}\b/g, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*(?:yrs?|years?|months?\s+bond|bond)\b/g, ' ')
      .trim();

    const hasCrUnit = /\b(?:cr|crore|crores)\b|\d+(?:\.\d+)?\s*cr\b/i.test(core);
    const hasLpaUnit = /\b(lac|lacs|lakh|lakhs|lpa)\b|\d+(?:\.\d+)?\s*l(?:\s*(?:p\.?\s*a\.?|per\s*annum|\-|to|$))/i.test(core);
    const hasAnnualMarker = hasCrUnit || hasLpaUnit || /\b(p\.?\s*a\.?|per\s*annum|annum|per\s*year|yearly)\b|\/\s*(?:yr|year)\b/i.test(core);
    const hasMonthlyMarker = /\b(p\.?\s*m\.?|per\s*month|monthly)\b|\/\s*(?:month|mo)\b/i.test(core);
    const hasCurrencyMarker = core.includes('₹') || /\b(inr|rs\.?)\b/i.test(core) || /\b\d+(?:\.\d+)?\s*k\b/i.test(core);

    if (!hasCrUnit && !hasLpaUnit && !hasAnnualMarker && !hasMonthlyMarker && !hasCurrencyMarker) {
      return null;
    }

    // Extract contiguous salary range only (avoids unrelated trailing numbers like "bonus 50000")
    const hasKUnit = /\d+(?:\.\d+)?\s*k\b/i.test(core);
    const rangeMatch = core.match(/(?:₹|inr|rs\.?)?\s*(\d+(?:\.\d+)?)\s*(cr|crores?|lac|lacs|lakh|lakhs|lpa|k|l)?(?:\s*(?:-|to)\s*(?:₹|inr|rs\.?)?\s*(\d+(?:\.\d+)?)\s*(cr|crores?|lac|lacs|lakh|lakhs|lpa|k|l)?)?/i);
    if (!rangeMatch || !rangeMatch[1]) return null;

    const unitFor = (rawNum, suffix, fallbackSuffix) => {
      const s = (suffix || '').toLowerCase();
      if (s) return s;
      const fb = (fallbackSuffix || '').toLowerCase();
      if (fb) {
        if ((fb.startsWith('cr') || fb.startsWith('lac') || fb.startsWith('lakh') || fb === 'lpa' || fb === 'l') && rawNum < 100) return fb;
        if (fb === 'k' && rawNum < 1000) return fb;
      }
      if (hasCrUnit && rawNum < 100) return 'cr';
      if (hasLpaUnit && rawNum < 100) return 'lpa';
      if (hasKUnit && rawNum < 1000) return 'k';
      return '';
    };

    const convertToMonthly = (numStr, rawSuffix, peerSuffix) => {
      const rawNum = parseFloat(numStr);
      if (isNaN(rawNum) || rawNum <= 0) return null;
      const eff = unitFor(rawNum, rawSuffix, peerSuffix);
      let val = rawNum;
      let isAnnual = false;

      if (eff.startsWith('cr')) {
        val = rawNum * 10000000;
        isAnnual = true;
      } else if (eff.startsWith('lac') || eff.startsWith('lakh') || eff === 'lpa' || eff === 'l') {
        val = rawNum * 100000;
        isAnnual = true;
      } else if (eff === 'k') {
        val = rawNum * 1000;
        isAnnual = hasAnnualMarker && !hasMonthlyMarker;
      } else {
        if (val <= 100) return null;
        isAnnual = (hasAnnualMarker && !hasMonthlyMarker) || (!hasMonthlyMarker && val > 100000);
      }

      const monthly = isAnnual ? Math.round(val / 12) : Math.round(val);
      return monthly > 0 ? monthly : null;
    };

    const monthlyVals = [];
    const m1 = convertToMonthly(rangeMatch[1], rangeMatch[2], rangeMatch[4]);
    if (m1 !== null) monthlyVals.push(m1);
    if (rangeMatch[3]) {
      const m2 = convertToMonthly(rangeMatch[3], rangeMatch[4], rangeMatch[2]);
      if (m2 !== null) monthlyVals.push(m2);
    }

    if (monthlyVals.length === 0) return null;

    return {
      minMonthly: Math.min(...monthlyVals),
      maxMonthly: Math.max(...monthlyVals),
      isLpa: hasLpaUnit || hasCrUnit
    };
  }

  // ============================================================================
  // 6. POST AGE / FRESHNESS PARSER
  // ============================================================================
  function parseJobAgeDays(text) {
    if (!text || typeof text !== 'string') return null;
    const lower = text.toLowerCase().trim();

    // Check explicit older ages FIRST so marketing copy like "Apply today!" never masks "Posted 15 days ago"
    if (lower.includes('30+ day') || lower.includes('30+ days') || lower.includes('> 30 days')) {
      return 31;
    }

    const monthMatch = lower.match(/(\d+)\s*\+?\s*months?\s*ago/);
    if (monthMatch && monthMatch[1]) {
      const m = parseInt(monthMatch[1], 10);
      if (!isNaN(m)) return m * 30;
    }

    const weekMatch = lower.match(/(\d+)\s*\+?\s*weeks?\s*ago/);
    if (weekMatch && weekMatch[1]) {
      const w = parseInt(weekMatch[1], 10);
      if (!isNaN(w)) return w * 7;
    }

    const dayMatch = lower.match(/(\d+)\s*\+?\s*days?\s*ago/);
    if (dayMatch && dayMatch[1]) {
      const d = parseInt(dayMatch[1], 10);
      if (!isNaN(d)) return d;
    }

    if (/\byesterday\b/.test(lower)) {
      return 1;
    }

    if (lower.includes('few days ago')) {
      return 2;
    }

    // Immediate / Today / Hours
    if (
      lower.includes('just now') ||
      lower.includes('few hours') ||
      lower.includes('moments ago') ||
      /\b\d*\s*hours?\s*ago\b/.test(lower) ||
      /\b\d*\s*(?:mins?|minutes?)\s*ago\b/.test(lower) ||
      /\b(?:posted\s+)?today\b/.test(lower)
    ) {
      return 0;
    }

    return null;
  }

  // Export to window / module
  const NaukriMatcher = {
    findScreeningAnswer,
    isSkillSpecificExperienceQuestion,
    normalizeDegreeCategory,
    normalizeNoticePeriod,
    extractRecruiterContact,
    isAiGigSpam,
    checkTitleRelevance,
    findBlacklistedKeyword,
    isBlacklisted,
    isCompanyBlocked,
    checkLocationMatch,
    parseExperienceRequirement,
    parseMonthlySalary,
    parseJobAgeDays,
    normalizeText
  };

  if (typeof window !== 'undefined') {
    window.NaukriMatcher = NaukriMatcher;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NaukriMatcher;
  }
})();
