/* ============================================
 * Folders Module — My Journey
 * Manages Folder Groups for Notes (Brain Dump & Journal)
 * ============================================ */
window.Folders = (function() {
  const STORAGE_KEY = 'mj_folders';
  const DEFAULT_FOLDERS = ['Ideas', 'Work', 'Personal'];

  function readLocalStorageFolders() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return null;
      const data = localStorage.getItem(STORAGE_KEY);
      if (data !== null) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) return parsed.slice();
      }
    } catch (e) {
      console.warn('Failed to parse folders:', e);
    }
    return null;
  }

  function getFolders() {
    const storage = typeof window !== 'undefined' ? window.MJStorage : null;
    if (storage && typeof storage.hasData === 'function') {
      if (storage.hasData(STORAGE_KEY)) {
        const stored = storage.getData(STORAGE_KEY);
        if (Array.isArray(stored)) return stored.slice();
      }
      // Wait for initial IndexedDB hydration before persisting defaults over a stored list.
      if (typeof storage.isReady === 'function' && !storage.isReady()) {
        return DEFAULT_FOLDERS.slice();
      }
    } else {
      const parsed = readLocalStorageFolders();
      if (parsed !== null) return parsed;
    }
    // Set default initial folders
    const defaults = DEFAULT_FOLDERS.slice();
    saveFolders(defaults);
    return defaults;
  }

  function saveFolders(folders) {
    const list = Array.isArray(folders) ? folders.slice() : [];
    try {
      const storage = typeof window !== 'undefined' ? window.MJStorage : null;
      const hasStorageWrite = Boolean(storage && typeof storage.setData === 'function');
      if (hasStorageWrite) {
        storage.setData(STORAGE_KEY, list);
      }
      const hasRealStorage = Boolean(hasStorageWrite && typeof storage.hasData === 'function');
      if (!hasRealStorage && typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      }
      if (!hasStorageWrite && window.Auth && window.Auth.getUser && window.Auth.getUser()) {
        window.Auth.syncSetData(STORAGE_KEY, list);
      }
    } catch (e) {
      console.error('Failed to save folders:', e);
    }
  }

  function addFolder(name) {
    const trimmed = (name || '').trim();
    if (!trimmed) throw new Error('Folder name cannot be empty.');
    if (trimmed.length > 25) throw new Error('Folder name must be under 25 characters.');
    
    const folders = getFolders();
    if (folders.some(f => f.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`Folder "${trimmed}" already exists.`);
    }
    folders.push(trimmed);
    saveFolders(folders);
    // A folder added after boot gets its course straight away; the boot migration
    // only covers folders that already existed when the app started.
    try {
      if (window.Courses && typeof window.Courses.migrateFromFolders === 'function') {
        window.Courses.migrateFromFolders(folders);
      }
    } catch (e) {}
    return trimmed;
  }

  function renameFolder(oldName, newName) {
    const trimmed = (newName || '').trim();
    if (!trimmed) throw new Error('Folder name cannot be empty.');
    if (oldName.toLowerCase() === trimmed.toLowerCase()) return;

    const folders = getFolders();
    if (folders.some(f => f.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`Folder "${trimmed}" already exists.`);
    }

    const idx = folders.findIndex(f => f === oldName);
    if (idx !== -1) {
      folders[idx] = trimmed;
      saveFolders(folders);
    }

    // Update notes in Brain Dump
    const thoughts = window.MJStorage.getData('mj_braindump');
    let updated = false;
    thoughts.forEach(t => {
      if (t.folder === oldName) {
        t.folder = trimmed;
        t.updatedAt = new Date().toISOString();
        updated = true;
      }
    });
    if (updated) window.MJStorage.setData('mj_braindump', thoughts);
    try {
      if (window.Courses && typeof window.Courses.findByFolderName === 'function' && typeof window.Courses.renameCourse === 'function') {
        const linked = window.Courses.findByFolderName(oldName);
        if (linked && linked.id) window.Courses.renameCourse(linked.id, trimmed);
      }
    } catch (e) {}
  }

  function deleteFolder(name) {
    const folders = getFolders().filter(f => f !== name);
    saveFolders(folders);

    // Reset notes that belonged to this folder to general/unfiled
    const thoughts = window.MJStorage.getData('mj_braindump');
    let updated = false;
    thoughts.forEach(t => {
      if (t.folder === name) {
        t.folder = '';
        t.updatedAt = new Date().toISOString();
        updated = true;
      }
    });
    if (updated) window.MJStorage.setData('mj_braindump', thoughts);
    try {
      if (window.Courses && typeof window.Courses.findByFolderName === 'function' && typeof window.Courses.archiveCourse === 'function') {
        const linked = window.Courses.findByFolderName(name);
        if (linked && linked.id && !linked.archived) window.Courses.archiveCourse(linked.id);
      }
    } catch (e) {}
  }

  return {
    getFolders,
    addFolder,
    renameFolder,
    deleteFolder
  };
})();
