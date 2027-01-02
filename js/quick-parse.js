/* ============================================
 * QuickParse Module - My Journey
 * Pure bilingual (EN + AR) date & priority parser
 * Zero DOM, zero I/O, local calendar math only
 * ============================================ */

(function(root) {
  'use strict';

  const WORD_CHAR_RE = /[a-z0-9_\u0621-\u064A\u066E-\u06D5]/;

  const EN_WEEKDAYS = {
    sunday: 0, sun: 0,
    monday: 1, mon: 1,
    tuesday: 2, tues: 2, tue: 2,
    wednesday: 3, wed: 3,
    thursday: 4, thurs: 4, thur: 4, thu: 4,
    friday: 5, fri: 5,
    saturday: 6, sat: 6
  };

  const AR_WEEKDAYS = {
    'الاحد': 0,
    'الاثنين': 1,
    'الثلاثاء': 2,
    'الاربعاء': 3,
    'الخميس': 4,
    'الجمعه': 5,
    'السبت': 6
  };

  const EN_MONTHS = {
    january: 1, jan: 1,
    february: 2, feb: 2,
    march: 3, mar: 3,
    april: 4, apr: 4,
    may: 5,
    june: 6, jun: 6,
    july: 7, jul: 7,
    august: 8, aug: 8,
    september: 9, sept: 9, sep: 9,
    october: 10, oct: 10,
    november: 11, nov: 11,
    december: 12, dec: 12
  };

  const AR_MONTHS = {
    'يناير': 1, 'كانون الثاني': 1,
    'فبراير': 2, 'شباط': 2,
    'مارس': 3, 'اذار': 3,
    'ابريل': 4, 'نيسان': 4,
    'مايو': 5, 'ايار': 5,
    'يونيو': 6, 'يونيه': 6, 'حزيران': 6,
    'يوليو': 7, 'يوليه': 7, 'تموز': 7,
    'اغسطس': 8, 'اب': 8,
    'سبتمبر': 9, 'ايلول': 9,
    'اكتوبر': 10, 'تشرين الاول': 10,
    'نوفمبر': 11, 'تشرين الثاني': 11,
    'ديسمبر': 12, 'كانون الاول': 12
  };

  const PRIORITY_DIGIT_MAP = {
    '1': 'high',
    '2': 'medium',
    '3': 'low'
  };

  const BANG_PRIORITY_MAP = {
    high: 'high',
    medium: 'medium',
    low: 'low',
    'عاجل': 'high',
    'مهم': 'high',
    'عادي': 'medium'
  };

  const EN_MONTH_PATTERN = 'january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec';
  const AR_MONTH_PATTERN = 'كانون\\s+الثاني|كانون\\s+الاول|تشرين\\s+الاول|تشرين\\s+الثاني|يناير|فبراير|مارس|ابريل|مايو|يونيو|يونيه|يوليو|يوليه|اغسطس|سبتمبر|اكتوبر|نوفمبر|ديسمبر|شباط|اذار|نيسان|ايار|حزيران|تموز|اب|ايلول';

  /**
   * Check whether a UTF-16 code unit is an Arabic tashkeel mark or tatweel.
   */
  function isStrippedArabicMark(code) {
    return code === 0x0640 ||
      (code >= 0x064B && code <= 0x065F) ||
      code === 0x0670;
  }

  /**
   * Normalize a single character (alef variants, maqsura, ta marbuta, digits, lowercase).
   */
  function normalizeChar(ch) {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) {
      return String.fromCharCode(0x30 + (code - 0x0660));
    }
    if (code >= 0x06F0 && code <= 0x06F9) {
      return String.fromCharCode(0x30 + (code - 0x06F0));
    }
    if (ch === '\u0623' || ch === '\u0625' || ch === '\u0622' || ch === '\u0671') {
      return '\u0627';
    }
    if (ch === '\u0649') {
      return '\u064A';
    }
    if (ch === '\u0629') {
      return '\u0647';
    }
    return ch.toLowerCase();
  }

  /**
   * Normalize text while keeping an exact map from normalized indices back to original offsets.
   * Trailing diacritics/tatweel extend the end offset of the letter they attach to.
   */
  function normalizeWithMap(str) {
    const normChars = [];
    const normStart = [];
    const normEnd = [];

    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (isStrippedArabicMark(code)) {
        if (normEnd.length > 0 && !/\s/.test(normChars[normChars.length - 1])) {
          normEnd[normEnd.length - 1] = i + 1;
        }
        continue;
      }

      const charStart = i;
      let ch = str[i];
      let charEnd = i + 1;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        const low = str.charCodeAt(i + 1);
        if (low >= 0xDC00 && low <= 0xDFFF) {
          ch = str.slice(i, i + 2);
          charEnd = i + 2;
          i++;
        }
      }

      const mapped = normalizeChar(ch);
      for (let k = 0; k < mapped.length; k++) {
        normChars.push(mapped[k]);
        normStart.push(charStart);
        normEnd.push(charEnd);
      }
    }

    return {
      norm: normChars.join(''),
      normStart,
      normEnd
    };
  }

  function isWordCharAt(norm, idx) {
    if (idx < 0 || idx >= norm.length) return false;
    return WORD_CHAR_RE.test(norm[idx]);
  }

  function hasWordBoundaries(norm, start, end) {
    return !isWordCharAt(norm, start - 1) && !isWordCharAt(norm, end);
  }

  function hasNumericDateBoundaries(norm, start, end) {
    if (start > 0) {
      const prev = norm[start - 1];
      if (prev === '/' || prev === '-' || WORD_CHAR_RE.test(prev)) return false;
      if (prev === '.' && start >= 2 && /\d/.test(norm[start - 2])) return false;
    }
    if (end < norm.length) {
      const next = norm[end];
      if (next === '/' || next === '-' || WORD_CHAR_RE.test(next)) return false;
      if (next === '.' && end + 1 < norm.length && /\d/.test(norm[end + 1])) return false;
    }
    return true;
  }

  function hasMonthDateBoundaries(norm, start, end) {
    if (!hasWordBoundaries(norm, start, end)) return false;
    if (/\d/.test(norm[start]) && start >= 2) {
      const prev = norm[start - 1];
      if ((prev === '/' || prev === '-' || prev === '.') && /\d/.test(norm[start - 2])) {
        return false;
      }
    }
    if (/\d/.test(norm[end - 1]) && end + 1 < norm.length) {
      const next = norm[end];
      if ((next === '/' || next === '-' || next === '.') && /\d/.test(norm[end + 1])) {
        return false;
      }
    }
    return true;
  }

  function toValidLocalNow(now) {
    const d = (now instanceof Date) ? now : (now ? new Date(now) : new Date());
    if (isNaN(d.getTime())) return new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  /**
   * Format a local Date as YYYY-MM-DD using existing global local date helpers when available.
   */
  function toLocalDateStr(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return '';
    if (typeof window !== 'undefined') {
      if (typeof window.formatLocalDate === 'function') return window.formatLocalDate(d);
      if (typeof window.getLocalDateStr === 'function') return window.getLocalDateStr(d);
    }
    if (typeof globalThis !== 'undefined') {
      if (typeof globalThis.formatLocalDate === 'function') return globalThis.formatLocalDate(d);
      if (typeof globalThis.getLocalDateStr === 'function') return globalThis.getLocalDateStr(d);
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function isValidYMD(y, m1, d) {
    if (!Number.isInteger(y) || !Number.isInteger(m1) || !Number.isInteger(d)) return false;
    if (y < 1900 || y > 2199 || m1 < 1 || m1 > 12 || d < 1 || d > 31) return false;
    const dt = new Date(y, m1 - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === (m1 - 1) && dt.getDate() === d;
  }

  function addDays(base, deltaDays) {
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
  }

  function addMonths(base, deltaMonths) {
    const first = new Date(base.getFullYear(), base.getMonth() + deltaMonths, 1);
    const y = first.getFullYear();
    const m = first.getMonth();
    const maxDay = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(base.getDate(), maxDay));
  }

  function nextWeekdayAfter(base, targetDow, pushOutOfCurrentWeek) {
    const todayDow = base.getDay();
    let delta = (targetDow - todayDow + 7) % 7;
    if (delta === 0) delta = 7;
    if (pushOutOfCurrentWeek && (todayDow + delta) <= 6) {
      delta += 7;
    }
    return addDays(base, delta);
  }

  function resolveDayMonth(base, day, month1, explicitYear) {
    if (explicitYear !== undefined) {
      if (!isValidYMD(explicitYear, month1, day)) return null;
      return new Date(explicitYear, month1 - 1, day);
    }
    const baseY = base.getFullYear();
    const baseM1 = base.getMonth() + 1;
    const baseD = base.getDate();

    if (month1 === 2 && day === 29) {
      for (let offset = 0; offset <= 8; offset++) {
        const candidateY = baseY + offset;
        if (isValidYMD(candidateY, 2, 29)) {
          if (offset > 0 || month1 > baseM1 || (month1 === baseM1 && day >= baseD)) {
            return new Date(candidateY, 1, 29);
          }
        }
      }
      return null;
    }

    if (!isValidYMD(baseY, month1, day)) return null;
    let targetY = baseY;
    if (month1 < baseM1 || (month1 === baseM1 && day < baseD)) {
      targetY += 1;
    }
    return new Date(targetY, month1 - 1, day);
  }

  function normalizeIgnoreRanges(ignore) {
    if (!Array.isArray(ignore)) return [];
    const ranges = [];
    for (let i = 0; i < ignore.length; i++) {
      const entry = ignore[i];
      let start;
      let end;
      if (Array.isArray(entry)) {
        start = entry[0];
        end = entry[1];
      } else if (entry && typeof entry === 'object') {
        start = entry.start;
        end = entry.end;
      }
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        ranges.push({ start, end });
      }
    }
    return ranges;
  }

  function overlapsAny(start, end, ranges) {
    for (let i = 0; i < ranges.length; i++) {
      if (start < ranges[i].end && ranges[i].start < end) {
        return true;
      }
    }
    return false;
  }

  function isPrecededByWord(norm, idx, word) {
    const prefix = norm.slice(0, idx);
    const m = prefix.match(/\s+$/);
    if (!m) return false;
    const wordEnd = idx - m[0].length;
    const wordStart = wordEnd - word.length;
    if (wordStart < 0) return false;
    if (norm.slice(wordStart, wordEnd) !== word) return false;
    return !isWordCharAt(norm, wordStart - 1);
  }

  /**
   * Scan normalized text using a global regex, checking boundaries and emitting candidates.
   */
  function scanPattern(norm, regexSource, boundaryFn, onMatch, candidates) {
    const re = new RegExp(regexSource, 'g');
    let m;
    while ((m = re.exec(norm)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (!boundaryFn(norm, start, end, m)) {
        re.lastIndex = start + 1;
        continue;
      }
      const resolved = onMatch(m, start, end);
      if (resolved) {
        candidates.push(resolved);
      }
    }
  }

  function addDateCandidate(candidates, type, normStartIdx, normEndIdx, dateObj) {
    if (!(dateObj instanceof Date) || isNaN(dateObj.getTime())) return null;
    const value = toLocalDateStr(dateObj);
    if (!value) return null;
    return { type, normStartIdx, normEndIdx, value };
  }

  function collectDateCandidates(norm, orig, normStart, baseDate) {
    const candidates = [];

    // 1. Relative EN & AR phrases
    scanPattern(
      norm,
      'day\\s+after\\s+tomorrow|tomorrow|tmrw|tmr|tom|today|tod|tonight|next\\s+week|next\\s+month|بعد\\s+(?:غد|بكره|بكرا)|غدا|بكره|بكرا|اليوم|الليله|الاسبوع\\s+(?:القادم|الجاي)|الشهر\\s+(?:القادم|الجاي)',
      hasWordBoundaries,
      (m, start, end) => {
        const phrase = m[0].replace(/\s+/g, ' ');
        let dt = null;
        if (phrase === 'today' || phrase === 'tod' || phrase === 'tonight' || phrase === 'اليوم' || phrase === 'الليله') {
          dt = baseDate;
        } else if (phrase === 'tomorrow' || phrase === 'tmrw' || phrase === 'tmr' || phrase === 'tom' || phrase === 'غدا' || phrase === 'بكره' || phrase === 'بكرا') {
          dt = addDays(baseDate, 1);
        } else if (phrase === 'day after tomorrow' || phrase === 'بعد غد' || phrase === 'بعد بكره' || phrase === 'بعد بكرا') {
          dt = addDays(baseDate, 2);
        } else if (phrase === 'next week' || phrase === 'الاسبوع القادم' || phrase === 'الاسبوع الجاي') {
          dt = addDays(baseDate, 7);
        } else if (phrase === 'next month' || phrase === 'الشهر القادم' || phrase === 'الشهر الجاي') {
          dt = addMonths(baseDate, 1);
        }
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 2. EN durations: in N day(s)/week(s)/month(s)
    scanPattern(
      norm,
      'in\\s+(\\d+)\\s+(days?|weeks?|months?)',
      hasWordBoundaries,
      (m, start, end) => {
        const n = parseInt(m[1], 10);
        if (!Number.isFinite(n) || n < 0 || n > 36500) return null;
        const unit = m[2];
        let dt = null;
        if (unit.startsWith('day')) dt = addDays(baseDate, n);
        else if (unit.startsWith('week')) dt = addDays(baseDate, n * 7);
        else if (unit.startsWith('month')) dt = addMonths(baseDate, n);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 3. AR durations: بعد / خلال ...
    scanPattern(
      norm,
      '(?:بعد|خلال)\\s+(?:(يومين|يوم|اسبوعين|اسبوع|شهرين|شهر)|(\\d+)\\s+(ايام|يوما|يوم|اسابيع|اسبوعا|اسبوع|اشهر|شهور|شهرا|شهر))',
      hasWordBoundaries,
      (m, start, end) => {
        let dt = null;
        if (m[1]) {
          const w = m[1];
          if (w === 'يوم') dt = addDays(baseDate, 1);
          else if (w === 'يومين') dt = addDays(baseDate, 2);
          else if (w === 'اسبوع') dt = addDays(baseDate, 7);
          else if (w === 'اسبوعين') dt = addDays(baseDate, 14);
          else if (w === 'شهر') dt = addMonths(baseDate, 1);
          else if (w === 'شهرين') dt = addMonths(baseDate, 2);
        } else if (m[2] && m[3]) {
          const n = parseInt(m[2], 10);
          if (!Number.isFinite(n) || n < 0 || n > 36500) return null;
          const unit = m[3];
          if (unit === 'ايام' || unit === 'يوم' || unit === 'يوما') dt = addDays(baseDate, n);
          else if (unit === 'اسابيع' || unit === 'اسبوع' || unit === 'اسبوعا') dt = addDays(baseDate, n * 7);
          else if (unit === 'اشهر' || unit === 'شهور' || unit === 'شهر' || unit === 'شهرا') dt = addMonths(baseDate, n);
        }
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 4. EN weekdays
    scanPattern(
      norm,
      '(?:(this|next)\\s+)?(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)',
      hasWordBoundaries,
      (m, start, end) => {
        const mod = m[1];
        if (!mod && isPrecededByWord(norm, start, 'every')) return null;
        const dow = EN_WEEKDAYS[m[2]];
        if (dow === undefined) return null;
        const dt = nextWeekdayAfter(baseDate, dow, mod === 'next');
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 5. AR weekdays
    scanPattern(
      norm,
      '(?:يوم\\s+)?(الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعه|السبت)(?:\\s+(القادمه|القادم|الجايه|الجاي))?',
      hasWordBoundaries,
      (m, start, end) => {
        const mod = m[2];
        if (!mod && isPrecededByWord(norm, start, 'كل')) return null;
        const dow = AR_WEEKDAYS[m[1]];
        if (dow === undefined) return null;
        const dt = nextWeekdayAfter(baseDate, dow, Boolean(mod));
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 6. Numeric ISO YYYY-MM-DD
    scanPattern(
      norm,
      '(\\d{4})-(\\d{1,2})-(\\d{1,2})',
      hasNumericDateBoundaries,
      (m, start, end) => {
        const y = parseInt(m[1], 10);
        const month1 = parseInt(m[2], 10);
        const day = parseInt(m[3], 10);
        if (!isValidYMD(y, month1, day)) return null;
        return addDateCandidate(candidates, 'date', start, end, new Date(y, month1 - 1, day));
      },
      candidates
    );

    // 7. Numeric day-first D/M/YYYY
    scanPattern(
      norm,
      '(\\d{1,2})/(\\d{1,2})/(\\d{4})',
      hasNumericDateBoundaries,
      (m, start, end) => {
        const day = parseInt(m[1], 10);
        const month1 = parseInt(m[2], 10);
        const y = parseInt(m[3], 10);
        if (!isValidYMD(y, month1, day)) return null;
        return addDateCandidate(candidates, 'date', start, end, new Date(y, month1 - 1, day));
      },
      candidates
    );

    // 8. Numeric day-first D/M
    scanPattern(
      norm,
      '(\\d{1,2})/(\\d{1,2})',
      hasNumericDateBoundaries,
      (m, start, end) => {
        const day = parseInt(m[1], 10);
        const month1 = parseInt(m[2], 10);
        const dt = resolveDayMonth(baseDate, day, month1);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 9. EN <day> <month> [year]
    scanPattern(
      norm,
      `(\\d{1,2})(?:st|nd|rd|th)?\\s+(${EN_MONTH_PATTERN})(?:,?\\s+(\\d{4}))?`,
      hasMonthDateBoundaries,
      (m, start, end) => {
        const day = parseInt(m[1], 10);
        const month1 = EN_MONTHS[m[2]];
        const explicitYear = m[3] ? parseInt(m[3], 10) : undefined;
        const dt = resolveDayMonth(baseDate, day, month1, explicitYear);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 10. EN <month> <day> [year]
    scanPattern(
      norm,
      `(${EN_MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`,
      hasMonthDateBoundaries,
      (m, start, end) => {
        const month1 = EN_MONTHS[m[1]];
        const day = parseInt(m[2], 10);
        const explicitYear = m[3] ? parseInt(m[3], 10) : undefined;
        const dt = resolveDayMonth(baseDate, day, month1, explicitYear);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 11. AR <day> <month> [year]
    scanPattern(
      norm,
      `(\\d{1,2})\\s+(${AR_MONTH_PATTERN})(?:\\s+(\\d{4}))?`,
      hasMonthDateBoundaries,
      (m, start, end) => {
        const day = parseInt(m[1], 10);
        const monthKey = m[2].replace(/\s+/g, ' ');
        const month1 = AR_MONTHS[monthKey];
        const explicitYear = m[3] ? parseInt(m[3], 10) : undefined;
        const dt = resolveDayMonth(baseDate, day, month1, explicitYear);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    // 12. AR <month> <day> [year]
    scanPattern(
      norm,
      `(${AR_MONTH_PATTERN})\\s+(\\d{1,2})(?:\\s+(\\d{4}))?`,
      hasMonthDateBoundaries,
      (m, start, end) => {
        const monthKey = m[1].replace(/\s+/g, ' ');
        if (monthKey === 'اب' && orig[normStart[start]] !== '\u0622') {
          return null;
        }
        const month1 = AR_MONTHS[monthKey];
        const day = parseInt(m[2], 10);
        const explicitYear = m[3] ? parseInt(m[3], 10) : undefined;
        const dt = resolveDayMonth(baseDate, day, month1, explicitYear);
        return addDateCandidate(candidates, 'date', start, end, dt);
      },
      candidates
    );

    return candidates;
  }

  function collectPriorityCandidates(norm) {
    const candidates = [];

    scanPattern(
      norm,
      'p([123])',
      hasWordBoundaries,
      (m, start, end) => ({
        type: 'priority',
        normStartIdx: start,
        normEndIdx: end,
        value: PRIORITY_DIGIT_MAP[m[1]]
      }),
      candidates
    );

    scanPattern(
      norm,
      '!(high|medium|low|عاجل|مهم|عادي)',
      (str, start, end) => start > 0 && str[start - 1] === '!' ? false : hasWordBoundaries(str, start, end),
      (m, start, end) => ({
        type: 'priority',
        normStartIdx: start,
        normEndIdx: end,
        value: BANG_PRIORITY_MAP[m[1]]
      }),
      candidates
    );

    return candidates;
  }

  function resolveNonOverlapping(candidates) {
    const sorted = candidates.slice().sort((a, b) => {
      const lenDiff = (b.normEndIdx - b.normStartIdx) - (a.normEndIdx - a.normStartIdx);
      if (lenDiff !== 0) return lenDiff;
      return a.normStartIdx - b.normStartIdx;
    });

    const accepted = [];
    for (let i = 0; i < sorted.length; i++) {
      const cand = sorted[i];
      let overlaps = false;
      for (let j = 0; j < accepted.length; j++) {
        const other = accepted[j];
        if (cand.normStartIdx < other.normEndIdx && other.normStartIdx < cand.normEndIdx) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        accepted.push(cand);
      }
    }
    return accepted;
  }

  function buildOriginalMatch(cand, orig, normStart, normEnd) {
    const start = normStart[cand.normStartIdx];
    const end = normEnd[cand.normEndIdx - 1];
    return {
      type: cand.type,
      start,
      end,
      text: orig.slice(start, end),
      value: cand.value
    };
  }

  /**
   * Parse natural-language due date (EN/AR) and priority from quick-capture text.
   */
  function resolveDateMatches(orig, { norm, normStart, normEnd }, baseDate, ignoreRanges) {
    return resolveNonOverlapping(collectDateCandidates(norm, orig, normStart, baseDate))
      .map((c) => buildOriginalMatch(c, orig, normStart, normEnd))
      .filter((m) => !overlapsAny(m.start, m.end, ignoreRanges))
      .sort((a, b) => a.start - b.start);
  }

  // Picker Clear needs every raw date range so an earlier phrase cannot
  // become the next inferred date. Normal parsing still picks the last one.
  function getDateMatches(text, options) {
    if (text === null || text === undefined || !String(text).trim()) return [];
    const orig = String(text);
    const opts = options || {};
    const normalized = normalizeWithMap(orig);
    if (!normalized.norm) return [];
    return resolveDateMatches(orig, normalized, toValidLocalNow(opts.now), normalizeIgnoreRanges(opts.ignore));
  }

  function parse(text, options) {
    if (text === null || text === undefined) {
      return { title: '', dueDate: '', priority: '', matches: [] };
    }
    const orig = String(text);
    const trimmedOrig = orig.trim();
    if (!trimmedOrig) {
      return { title: '', dueDate: '', priority: '', matches: [] };
    }

    const opts = (options && typeof options === 'object') ? options : {};
    const kind = opts.kind === 'goal' ? 'goal' : 'task';
    const baseDate = toValidLocalNow(opts.now);
    const ignoreRanges = normalizeIgnoreRanges(opts.ignore);

    const { norm, normStart, normEnd } = normalizeWithMap(orig);
    if (!norm) {
      return { title: trimmedOrig, dueDate: '', priority: '', matches: [] };
    }

    const rawDateCandidates = collectDateCandidates(norm, orig, normStart, baseDate);
    const resolvedDates = resolveNonOverlapping(rawDateCandidates)
      .map((c) => buildOriginalMatch(c, orig, normStart, normEnd))
      .filter((m) => !overlapsAny(m.start, m.end, ignoreRanges))
      .sort((a, b) => a.start - b.start);

    const lastDate = resolvedDates.length > 0 ? resolvedDates[resolvedDates.length - 1] : null;

    let lastPriority = null;
    if (kind !== 'goal') {
      const rawPriorityCandidates = collectPriorityCandidates(norm);
      const resolvedPriorities = resolveNonOverlapping(rawPriorityCandidates)
        .map((c) => buildOriginalMatch(c, orig, normStart, normEnd))
        .filter((m) => !overlapsAny(m.start, m.end, ignoreRanges))
        .sort((a, b) => a.start - b.start);
      if (resolvedPriorities.length > 0) {
        lastPriority = resolvedPriorities[resolvedPriorities.length - 1];
      }
    }

    const chosen = [];
    if (lastDate) chosen.push(lastDate);
    if (lastPriority) chosen.push(lastPriority);
    chosen.sort((a, b) => a.start - b.start);

    if (chosen.length === 0) {
      return {
        title: trimmedOrig,
        dueDate: '',
        priority: '',
        matches: []
      };
    }

    const parts = [];
    let cursor = 0;
    for (let i = 0; i < chosen.length; i++) {
      const m = chosen[i];
      if (m.start > cursor) {
        parts.push(orig.slice(cursor, m.start));
      }
      cursor = Math.max(cursor, m.end);
    }
    if (cursor < orig.length) {
      parts.push(orig.slice(cursor));
    }

    const cleanTitle = parts.join('').replace(/\s+/g, ' ').trim();
    if (!cleanTitle) {
      return {
        title: trimmedOrig,
        dueDate: '',
        priority: '',
        matches: []
      };
    }

    return {
      title: cleanTitle,
      dueDate: lastDate ? lastDate.value : '',
      priority: lastPriority ? lastPriority.value : '',
      matches: chosen
    };
  }

  const QuickParse = {
    parse,
    getDateMatches
  };

  if (typeof window !== 'undefined') {
    window.QuickParse = QuickParse;
  }
  if (typeof root !== 'undefined') {
    root.QuickParse = QuickParse;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QuickParse;
  }

  return QuickParse;
})(typeof globalThis !== 'undefined' ? globalThis : this);
