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
      createdAt: typeof c.createdAt === 'number' ? c.createdAt : Date.now(),
      updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now()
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

  // One course per folder name, generated once and kept stable on later runs.
  // Notes that carry a folder but no courseId adopt the matching course.
  function migrateFromFolders(folderNames) {
    const names = Array.isArray(folderNames) ? folderNames : [];
    const list = readRaw().map(normalizeCourse);
    const created = [];
    names.forEach(function(rawName) {
      const name = String(rawName || '').trim();
      if (!name) return;
      const exists = list.filter(function(c) {
        return c.name.toLowerCase() === name.toLowerCase();
      })[0];
      if (exists) return;
      const course = normalizeCourse({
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

    return { courses: list, created: created, relinked: relinked };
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
