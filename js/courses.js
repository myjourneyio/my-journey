/* ============================================
 * Courses Module - My Journey
 * Stable course records for the student notes model.
 * A course is a record with an id, not a folder name.
 * ============================================ */
window.Courses = (function() {
  const STORAGE_KEY = 'mj_courses';

  // Same visual family as note colours so a course chip never clashes with a note card.
  const PALETTE = [
    '#5B7FFF', '#8B5CF6', '#10B981', '#F59E0B',
    '#EF4444', '#EC4899', '#06B6D4', '#84CC16'
  ];

  let idCounter = 0;

  function newId() {
    idCounter += 1;
    const stamp = Date.now().toString(36);
    const salt = Math.random().toString(36).slice(2, 8);
    return 'crs_' + stamp + salt + idCounter.toString(36);
  }

  function storage() {
    return (typeof window !== 'undefined' && window.MJStorage) ? window.MJStorage : null;
  }

  function readRaw() {
    const s = storage();
    try {
      if (s && typeof s.hasData === 'function' && s.hasData(STORAGE_KEY)) {
        const data = s.getData(STORAGE_KEY);
        if (Array.isArray(data)) return data.slice();
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.slice();
        }
      }
    } catch (e) {
      console.warn('Failed to read courses:', e);
    }
    return [];
  }

  function writeRaw(list) {
    const s = storage();
    try {
      if (s && typeof s.setData === 'function') {
        s.setData(STORAGE_KEY, list);
        return;
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      }
    } catch (e) {
      console.error('Failed to save courses:', e);
    }
  }

  function normalizeTerm(term) {
    const value = String(term || '').trim().toLowerCase();
    if (value === 'fall' || value === 'spring' || value === 'summer') return value;
    return '';
  }

  function normalizeYear(year) {
    const n = parseInt(year, 10);
    if (!isFinite(n) || n < 2000 || n > 2100) return null;
    return n;
  }

  // Course records keep their timestamps as epoch milliseconds locally, but a synced row
  // comes back as an ISO string from Postgres. Accept both, so a round trip through the
  // cloud does not silently rewrite a course's created date.
  function toStamp(value) {
    if (typeof value === 'number' && isFinite(value) && value > 0) return value;
    if (typeof value === 'string' && value) {
      const parsed = Date.parse(value);
      if (!isNaN(parsed)) return parsed;
      if (/^\d+$/.test(value)) return Number(value);
    }
    return Date.now();
  }

  function normalizeCourse(course) {
    const c = course && typeof course === 'object' ? course : {};
    return {
      id: typeof c.id === 'string' && c.id ? c.id : newId(),
      name: String(c.name || '').trim(),
      code: String(c.code || '').trim(),
      term: normalizeTerm(c.term),
      year: normalizeYear(c.year),
      color: typeof c.color === 'string' && c.color ? c.color : PALETTE[0],
      archived: c.archived === true,
      createdAt: toStamp(c.createdAt),
      updatedAt: toStamp(c.updatedAt)
    };
  }

  function getCourses(options) {
    const includeArchived = Boolean(options && options.includeArchived);
    const list = readRaw().map(normalizeCourse);
    return includeArchived ? list : list.filter(function(c) { return !c.archived; });
  }

  function getCourse(id) {
    if (!id) return null;
    const found = readRaw().map(normalizeCourse).filter(function(c) { return c.id === id; })[0];
    return found || null;
  }

  function findByFolderName(name) {
    const needle = String(name || '').trim().toLowerCase();
    if (!needle) return null;
    const found = readRaw().map(normalizeCourse).filter(function(c) {
      return c.name.trim().toLowerCase() === needle;
    })[0];
    return found || null;
  }

  function nextColor(list) {
    return PALETTE[list.length % PALETTE.length];
  }

  function createCourse(fields) {
    const list = readRaw().map(normalizeCourse);
    const name = String((fields && fields.name) || '').trim();
    if (!name) return null;
    const existing = list.filter(function(c) {
      return c.name.toLowerCase() === name.toLowerCase();
    })[0];
    if (existing) return existing;
    const course = normalizeCourse(Object.assign({}, fields, {
      name: name,
      color: (fields && fields.color) || nextColor(list),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }));
    list.push(course);
    writeRaw(list);
    return course;
  }

  function updateCourse(id, patch) {
    const list = readRaw().map(normalizeCourse);
    let updated = null;
    const next = list.map(function(c) {
      if (c.id !== id) return c;
      updated = normalizeCourse(Object.assign({}, c, patch, { id: c.id, updatedAt: Date.now() }));
      return updated;
    });
    if (updated) writeRaw(next);
    return updated;
  }

  function renameCourse(id, name) {
    const clean = String(name || '').trim();
    if (!clean) return null;
    return updateCourse(id, { name: clean });
  }

  function setCourseColor(id, color) {
    return updateCourse(id, { color: color });
  }

  function archiveCourse(id) { return updateCourse(id, { archived: true }); }
  function unarchiveCourse(id) { return updateCourse(id, { archived: false }); }

  // Archive is the default for a course that still holds notes. Deleting returns
  // the affected notes so the caller can clear their courseId in one pass.
  function deleteCourse(id) {
    const list = readRaw().map(normalizeCourse);
    const target = list.filter(function(c) { return c.id === id; })[0];
    if (!target) return { deleted: false, affectedNotes: [] };
    const next = list.filter(function(c) { return c.id !== id; });
    writeRaw(next);
    return { deleted: true, affectedNotes: notesForCourse(id).map(function(n) { return n.id; }) };
  }

  function notes() {
    const s = storage();
    try {
      if (s && typeof s.getData === 'function') {
        const data = s.getData('mj_braindump');
        if (Array.isArray(data)) return data;
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        const raw = localStorage.getItem('mj_braindump');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  }

  function notesForCourse(id) {
    if (!id) return [];
    return notes().filter(function(n) { return n && n.courseId === id; });
  }

  function writeNotes(list) {
    const s = storage();
    try {
      if (s && typeof s.setData === 'function') {
        s.setData('mj_braindump', list);
        return true;
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem('mj_braindump', JSON.stringify(list));
        return true;
      }
    } catch (e) {
      console.error('Failed to save notes during course migration:', e);
    }
    return false;
  }

  // A course created from a folder name gets an id both devices can compute, so the
  // same folder does not become two courses on two devices. The owner id is part of
  // the hash because public.courses.id is a global primary key: a name-only hash would
  // collide between two students who both have "Physics". Without an owner (a local
  // profile that never signed in) we keep the random id, which cannot collide across
  // owners; reconcileDuplicates() collapses the result once a second device appears.
  function hash64(text) {
    let a = 0x811c9dc5;
    let b = 5381;
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193) >>> 0;
      b = (Math.imul(b, 33) + c) >>> 0;
    }
    return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
  }

  function normalizeName(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function deterministicId(ownerId, name) {
    const owner = String(ownerId || '').trim();
    if (!owner) return null;
    return 'crs_' + hash64(owner + '|' + normalizeName(name));
  }

  function ownerId() {
    try {
      if (typeof window === 'undefined' || !window.Auth || typeof window.Auth.getUser !== 'function') return '';
      const user = window.Auth.getUser();
      return (user && user.id) ? String(user.id) : '';
    } catch (e) {
      return '';
    }
  }

  // One course per folder name, generated once and kept stable on later runs.
  // Notes that carry a folder but no courseId adopt the matching course.
  function migrateFromFolders(folderNames) {
    const names = Array.isArray(folderNames) ? folderNames : [];
    const list = readRaw().map(normalizeCourse);
    const owner = ownerId();
    const created = [];
    names.forEach(function(rawName) {
      const name = String(rawName || '').trim();
      if (!name) return;
      const exists = list.filter(function(c) {
        return c.name.toLowerCase() === name.toLowerCase();
      })[0];
      if (exists) return;
      const sharedId = deterministicId(owner, name);
      if (sharedId && list.filter(function(c) { return c.id === sharedId; })[0]) return;
      const course = normalizeCourse({
        ...(sharedId ? { id: sharedId } : {}),
        name: name,
        color: nextColor(list),
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      list.push(course);
      created.push(course);
    });
    if (created.length) writeRaw(list);

    const byName = {};
    list.forEach(function(c) { byName[c.name.trim().toLowerCase()] = c.id; });

    let relinked = 0;
    const allNotes = notes();
    const nextNotes = allNotes.map(function(note) {
      if (!note || note.courseId) return note;
      const folder = typeof note.folder === 'string' ? note.folder.trim().toLowerCase() : '';
      if (!folder || !byName[folder]) return note;
      relinked += 1;
      return Object.assign({}, note, { courseId: byName[folder] });
    });
    if (relinked) writeNotes(nextNotes);

    const merged = reconcileDuplicates();
    return {
      courses: readRaw().map(normalizeCourse),
      created: created,
      relinked: relinked,
      merged: merged.merged,
      mergedNotes: merged.relinked
    };
  }

  // Two devices that each migrated the same folder end up with two courses of the same
  // name. Collapse them to one: the lowest id wins, because every device sees the same
  // set once it syncs and so every device picks the same winner. The loser is archived
  // rather than deleted, so no device has to be trusted to have seen the delete and no
  // row disappears from the cloud; its notes move to the winner.
  // Name alone is not the key: two hand-made courses may share a name across terms.
  function reconcileDuplicates() {
    const list = readRaw().map(normalizeCourse);
    const keyOf = function(c) {
      return normalizeName(c.name) + '|' + (c.term || '') + '|' + (c.year || '');
    };
    const groups = {};
    list.forEach(function(c) {
      if (c.archived) return; // already collapsed on an earlier boot
      const key = keyOf(c);
      if (!groups[key]) groups[key] = [];
      groups[key].push(c);
    });

    const repoint = {};
    const archivedIds = new Set();
    const byId = {};
    let merged = 0;

    Object.keys(groups).forEach(function(key) {
      const group = groups[key].slice().sort(function(a, b) {
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      let survivor = group[0];
      const rest = group.slice(1);
      if (rest.length) {
        const patch = {};
        ['code', 'term', 'color'].forEach(function(field) {
          if (survivor[field]) return;
          const donor = rest.filter(function(c) { return c[field]; })[0];
          if (donor) patch[field] = donor[field];
        });
        if (!survivor.year) {
          const donor = rest.filter(function(c) { return c.year; })[0];
          if (donor) patch.year = donor.year;
        }
        if (Object.keys(patch).length) {
          survivor = Object.assign({}, survivor, patch, { updatedAt: Date.now() });
        }
        rest.forEach(function(dup) {
          repoint[dup.id] = survivor.id;
          archivedIds.add(dup.id);
          merged += 1;
        });
      }
      byId[survivor.id] = survivor;
    });

    // A note can arrive from another device still pointing at a collapsed course.
    list.forEach(function(c) {
      if (!c.archived || repoint[c.id]) return;
      const live = byId[c.id] ? null : Object.keys(byId).map(function(id) { return byId[id]; })
        .filter(function(s) { return keyOf(s) === keyOf(c); })[0];
      if (live) repoint[c.id] = live.id;
    });

    const next = list.map(function(c) {
      if (!archivedIds.has(c.id)) return byId[c.id] || c;
      return Object.assign({}, c, { archived: true, updatedAt: Date.now() });
    });

    let relinked = 0;
    const nextNotes = notes().map(function(note) {
      if (!note || !note.courseId || !repoint[note.courseId]) return note;
      relinked += 1;
      return Object.assign({}, note, { courseId: repoint[note.courseId] });
    });

    if (!merged && !relinked) return { merged: 0, relinked: 0 };
    if (merged) writeRaw(next);
    if (relinked) writeNotes(nextNotes);
    return { merged: merged, relinked: relinked };
  }

  function clear() {
    writeRaw([]);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    PALETTE: PALETTE,
    newId: newId,
    normalizeCourse: normalizeCourse,
    getCourses: getCourses,
    getCourse: getCourse,
    findByFolderName: findByFolderName,
    deterministicId: deterministicId,
    reconcileDuplicates: reconcileDuplicates,
    createCourse: createCourse,
    updateCourse: updateCourse,
    renameCourse: renameCourse,
    setCourseColor: setCourseColor,
    archiveCourse: archiveCourse,
    unarchiveCourse: unarchiveCourse,
    deleteCourse: deleteCourse,
    notesForCourse: notesForCourse,
    migrateFromFolders: migrateFromFolders,
    clear: clear
  };
})();
