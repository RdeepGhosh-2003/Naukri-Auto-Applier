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

    // 1. Extract Email addresses (trim jammed non-domain words like ".workwhatsapp" or ".comapply")
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    const rawEmails = clean.match(emailRegex) || [];
    const jammedTldRegex = /^([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|in|co\.in|org|net|edu|gov|io|ai|co|work|tech|info|biz|me|us|uk))(?:whatsapp|contact|call|apply|hr|email|phone|send|resume|now|here).*$/i;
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

    // 2. Extract Indian mobile numbers and contact phone numbers
    // Matches +91 9876543210, 09876543210, 9876543210, 88888 88888, WhatsApp: 9876543210
    const phoneMatches = [];

    // Contextual patterns (call, contact, whatsapp, reach, mobile, ph, hr)
    const contextPhoneRegex = /(?:whatsapp|wa\.me|contact|call|reach|phone|ph|mobile|hr|hiring manager|send resume to)?\s*[:\-]?\s*(?:\+91[\-\s]?)?([6-9]\d{4}[\-\s]?\d{5}|[6-9]\d{9})\b/gi;
    let match;
    while ((match = contextPhoneRegex.exec(clean)) !== null) {
      if (match[1]) {
        const rawDigits = match[1].replace(/[\-\s]/g, '');
        if (rawDigits.length === 10 && /^[6-9]/.test(rawDigits)) {
          phoneMatches.push(rawDigits);
        }
      }
    }

    // Direct standalone 10-digit Indian mobile regex
    const mobileRegex = /(?:\+?91[\-\s]?)?\b([6-9]\d{9})\b/g;
    while ((match = mobileRegex.exec(clean)) !== null) {
      if (match[1]) {
        phoneMatches.push(match[1]);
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

        // Strategy 1: Exact or bounded phrase containment
        if (cleanLabel === key) {
          score = 1.0;
        } else if (key.length <= 4) {
          const boundaryRegex = new RegExp(`\\b${escapeRegex(key)}\\b`, 'i');
          if (boundaryRegex.test(cleanLabel)) {
            score = 0.95 + Math.min(0.04, key.length * 0.005);
          }
        } else if (cleanLabel.includes(key)) {
          score = 0.95 + Math.min(0.04, key.length * 0.001);
        } else if (cleanLabel.length >= 4 && key.includes(cleanLabel)) {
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
    const tLower = title.toLowerCase();
    const cLower = company.toLowerCase();
    const full = `${title} ${text}`.toLowerCase();

    // Check spam companies
    if (SPAM_COMPANIES.some(sc => cLower.includes(sc) || tLower.includes(sc))) {
      return { isSpam: true, reason: 'Known AI annotation/gig platform' };
    }

    // Check gig titles
    if (GIG_TITLE_KEYWORDS.some(k => tLower.includes(k))) {
      return { isSpam: true, reason: 'AI annotation/gig job title' };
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
  const UNRELATED_ANALYST_DOMAINS_RE = /\b(seo|sem|smm|ppc|tax|taxation|gst|transfer\s*pricing|payroll|compliances?|aml|kyc|kyb|conflicts|network|noc|soc|cyber\s*security|cybersecurity|infosec|information\s*security|servicenow|service\s*now|sap|oracle|erp|ar\s+analys\w*|ap\s+analys\w*|accounts\s*payable|accounts\s*receivable|order\s*to\s*cash|o2c|r2r|p2p|ptp|rcm|hospital\s*billing|medical\s*billing|clinical|pharma|hplc|gc-ms|wet\s*lab|qc\s*chemist|lab\s*chemist|microbiology|production\s*support|application\s*support|service\s*desk|help\s*desk|helpdesk|voice\s*process|chat\s*process|bpo|tele\s*call\w*|telecall\w*|staffing|talent\s*acquisition|recruiter|recruitment|hr|human\s*resource|content\s*analys\w*|cultural\s*intelligence|actuarial|claims|equity\s*research|treasury|underwriting|internal\s*audit|procurement|sourcing|sustainability|sustainable\s*operations|gis|vibration|legal|collections?|devops|terraform|kubernetes|aws\s+config\w*)\b/i;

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

  // Negative Keywords Blacklist (Flexible separators, stems/plurals, strict boundaries)
  function findBlacklistedKeyword(text, blacklistStr) {
    if (!text || !blacklistStr) return null;
    const normalized = normalizeText(text).toLowerCase();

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
      if (regex.test(normalized)) {
        return token;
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

    const legalSuffixRe = /\s+(?:pvt|private|ltd|limited|inc|llp|llc|corp|corporation|services|solutions|consulting|consultancy|technologies|technology|india|group)+$/g;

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

  // Strict Location Filter & Regional Aliases
  function checkLocationMatch(jobLocation, targetLocation) {
    if (!targetLocation) return true;
    const target = targetLocation.toLowerCase().trim();
    const loc = (jobLocation || '').toLowerCase().trim();

    // 1. Countrywide India
    if (target === 'india' || target === 'all india' || target.includes('all india')) {
      return true;
    }

    // 2. Remote / Hybrid matching
    if (target.includes('remote') && (loc.includes('remote') || loc.includes('work from home') || loc.includes('wfh'))) {
      return true;
    }

    // 3. Delhi NCR Aliases
    const ncrAliases = ['delhi', 'new delhi', 'ncr', 'gurgaon', 'gurugram', 'noida', 'greater noida', 'faridabad', 'ghaziabad'];
    if (ncrAliases.some(alias => target.includes(alias))) {
      return ncrAliases.some(alias => loc.includes(alias)) || loc.includes('remote');
    }

    // 4. Bengaluru / Bangalore
    if (target.includes('bangalore') || target.includes('bengaluru')) {
      return loc.includes('bangalore') || loc.includes('bengaluru') || loc.includes('remote');
    }

    // 5. Mumbai Metropolitan
    if (target.includes('mumbai') || target.includes('navi mumbai') || target.includes('thane')) {
      return loc.includes('mumbai') || loc.includes('navi mumbai') || loc.includes('thane') || loc.includes('remote');
    }

    // 6. Hyderabad / Secunderabad
    if (target.includes('hyderabad') || target.includes('secunderabad')) {
      return loc.includes('hyderabad') || loc.includes('secunderabad') || loc.includes('remote');
    }

    // 7. Direct containment (strip common Indian state names so "Pune, Maharashtra" doesn't match all of Maharashtra)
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
    if (cleanTargetTokens.length === 0) return true;
    return cleanTargetTokens.some(t => loc.includes(t)) || loc.includes('remote') || loc.includes('work from home');
  }

  // ============================================================================
  // 4. EXPERIENCE REQUIREMENT PARSER
  // ============================================================================
  function extractMinExperienceFromText(text, allowFresherWords = true) {
    if (!text) return null;
    const clean = normalizeText(text).toLowerCase();

    const expPatterns = [
      /(?:experience|exp)\s*(?:required|needed|mandatory)?\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(?:to|-|\+)?\s*(\d+(?:\.\d+)?)?\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:relevant\s+)?experience)?/i,
      /(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs?)(?:\s+(?:of\s+)?(?:relevant\s+)?experience)?/i,
      /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+)?experience/i,
      /minimum\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*(?:years?|yrs?)/i,
      /at least\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*yrs/i,
      /(\d+(?:\.\d+)?)\s*yrs/i
    ];

    for (const pat of expPatterns) {
      const match = clean.match(pat);
      if (match && match[1]) {
        const val = parseFloat(match[1]);
        if (!isNaN(val) && val >= 0 && val <= 30) {
          return val;
        }
      }
    }

    if (allowFresherWords && /\b(fresher|entry level|intern|trainee|no experience required|freshers(?:\s+are)?\s+welcome)\b/i.test(clean)) {
      return 0;
    }

    return null;
  }

  function parseExperienceRequirement(title = '', description = '', badge = '') {
    // 1. Authoritative Naukri badge (e.g. "1-3 Yrs", "0-5 Yrs") takes highest priority
    const badgeExp = extractMinExperienceFromText(badge, true);
    if (badgeExp !== null) return badgeExp;

    // 2. Job title explicit years or fresher hints
    const titleExp = extractMinExperienceFromText(title, true);
    if (titleExp !== null) return titleExp;

    // 3. Description explicit experience patterns (prefer explicit numbers over "intern"/"fresher" mention)
    const descExplicitExp = extractMinExperienceFromText(description, false);
    if (descExplicitExp !== null) return descExplicitExp;

    const descFresherExp = extractMinExperienceFromText(description, true);
    if (descFresherExp !== null) return descFresherExp;

    // 4. Senior role title hints
    if (/\b(senior|sr\.|lead|manager|principal|architect|director|head of)\b/i.test(title)) {
      if (!/\b(executive|assistant|junior|jr\.|trainee|associate)\b/i.test(title)) {
        return 4;
      }
    }

    return null; // Unlisted
  }

  // ============================================================================
  // 5. SALARY PARSER (INR, LPA, P.A., Hybrid & Monthly)
  // ============================================================================
  function parseMonthlySalary(salaryStr) {
    if (!salaryStr || typeof salaryStr !== 'string') return null;
    const lower = normalizeText(salaryStr).toLowerCase().replace(/,/g, '');

    if (/\b(not disclosed|undisclosed|negotiable|as per industry|best in industry|competitive)\b/i.test(lower)) {
      return null;
    }

    if (/\bunpaid\b/i.test(lower)) {
      return { minMonthly: 0, maxMonthly: 0, isLpa: false };
    }

    const hasLpaUnit = /\b(lac|lacs|lakh|lakhs|lpa)\b/i.test(lower);
    const hasAnnualMarker = hasLpaUnit || /\b(p\.?\s*a\.?|per\s*annum|annum|per\s*year|yearly|\/\s*yr)\b/i.test(lower);
    const hasMonthlyMarker = /\b(p\.?\s*m\.?|per\s*month|monthly|\/\s*month|\/\s*mo)\b/i.test(lower);
    const hasCurrencyMarker = lower.includes('₹') || /\b(inr|rs\.?)\b/i.test(lower) || /\b\d+(?:\.\d+)?\s*k\b/i.test(lower);

    if (!hasLpaUnit && !hasAnnualMarker && !hasMonthlyMarker && !hasCurrencyMarker) {
      return null;
    }

    // Parse numbers along with optional unit suffix ("50000 - 3 lacs pa", "70000-90000 p.a.", "30k - 40k pm")
    const tokenRegex = /(\d+(?:\.\d+)?)\s*(lac|lacs|lakh|lakhs|lpa|k)?/gi;
    const monthlyVals = [];
    let match;

    while ((match = tokenRegex.exec(lower)) !== null) {
      const rawNum = parseFloat(match[1]);
      if (isNaN(rawNum) || rawNum <= 0) continue;

      const suffix = (match[2] || '').toLowerCase();
      let annualOrMonthlyVal = rawNum;
      let valIsAnnual = false;

      if (suffix.startsWith('lac') || suffix.startsWith('lakh') || suffix === 'lpa') {
        annualOrMonthlyVal = rawNum * 100000;
        valIsAnnual = true;
      } else if (suffix === 'k') {
        annualOrMonthlyVal = rawNum * 1000;
        valIsAnnual = hasAnnualMarker && !hasMonthlyMarker;
      } else if (hasLpaUnit && rawNum < 100) {
        // e.g. "7-9 Lacs PA" where first number doesn't repeat "Lacs"
        annualOrMonthlyVal = rawNum * 100000;
        valIsAnnual = true;
      } else {
        // Plain rupee number like "50000" or "70000" or "400000"
        if (annualOrMonthlyVal <= 100) continue; // Skip stray small numbers like "10%"
        valIsAnnual = (hasAnnualMarker && !hasMonthlyMarker) || (!hasMonthlyMarker && annualOrMonthlyVal > 100000);
      }

      const monthly = valIsAnnual ? Math.round(annualOrMonthlyVal / 12) : Math.round(annualOrMonthlyVal);
      if (monthly > 0) monthlyVals.push(monthly);
    }

    if (monthlyVals.length === 0) return null;

    return {
      minMonthly: Math.min(...monthlyVals),
      maxMonthly: Math.max(...monthlyVals),
      isLpa: hasLpaUnit
    };
  }

  // ============================================================================
  // 6. POST AGE / FRESHNESS PARSER
  // ============================================================================
  function parseJobAgeDays(text) {
    if (!text || typeof text !== 'string') return null;
    const lower = text.toLowerCase().trim();

    // 1. Immediate / Today / Hours
    if (
      lower.includes('just now') ||
      lower.includes('today') ||
      lower.includes('few hours') ||
      lower.includes('moments ago') ||
      /\b\d*\s*hours?\s*ago\b/.test(lower) ||
      /\b\d*\s*(?:mins?|minutes?)\s*ago\b/.test(lower)
    ) {
      return 0;
    }

    if (lower.includes('few days ago')) {
      return 2;
    }

    // 2. Day(s) ago: "1 Day Ago", "3 Days Ago", "30+ Days Ago"
    if (lower.includes('30+ day') || lower.includes('30+ days') || lower.includes('> 30 days')) {
      return 31;
    }

    const dayMatch = lower.match(/(\d+)\s*\+?\s*days?\s*ago/);
    if (dayMatch && dayMatch[1]) {
      const d = parseInt(dayMatch[1], 10);
      if (!isNaN(d)) return d;
    }

    // 3. Week(s) ago
    const weekMatch = lower.match(/(\d+)\s*\+?\s*weeks?\s*ago/);
    if (weekMatch && weekMatch[1]) {
      const w = parseInt(weekMatch[1], 10);
      if (!isNaN(w)) return w * 7;
    }

    // 4. Month(s) ago
    const monthMatch = lower.match(/(\d+)\s*\+?\s*months?\s*ago/);
    if (monthMatch && monthMatch[1]) {
      const m = parseInt(monthMatch[1], 10);
      if (!isNaN(m)) return m * 30;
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
