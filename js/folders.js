/* ============================================
 * Folders Module — My Journey
 * Manages Folder Groups for Notes (Brain Dump & Journal)
 * ============================================ */
window.Folders = (function() {
  const STORAGE_KEY = 'mj_folders';
  const DEFAULT_FOLDERS = ['Ideas', 'Work', 'Personal'];

  function getFolders() {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (data) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Failed to parse folders:', e);
    }
    // Set default initial folders
    saveFolders(DEFAULT_FOLDERS);
    return DEFAULT_FOLDERS;
  }

  function saveFolders(folders) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(folders));
      if (window.Auth && window.Auth.getUser && window.Auth.getUser()) {
        window.Auth.syncSetData(STORAGE_KEY, folders);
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
  }

  return {
    getFolders,
    addFolder,
    renameFolder,
    deleteFolder
  };
})();
