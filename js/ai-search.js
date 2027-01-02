/* ============================================
 * Local AI Search Module - My Journey
 * Uses Transformers.js for on-device semantic search
 * ============================================ */
window.AISearch = (function() {
  let extractor = null;
  let isReady = false;
  let isDownloading = false;
  let isUnavailable = false;
  let embeddingsCache = [];

  function t(key, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key);
      if (val && val !== key) return val;
    }
    return fallback || key;
  }

  async function initModel(progressCallback, statusCallback) {
    if (isReady) return true;
    if (isDownloading) return false;
    isDownloading = true;

    try {
      if (statusCallback) statusCallback(t('search.ai_model_downloading', 'Downloading Local AI model (~25MB)... This only happens once.'));
      
      // Dynamically import transformers from local vendor folder without fetching from a CDN
      let transformers = null;
      try {
        transformers = await import('../vendor/transformers.min.mjs');
      } catch (e) {
        try {
          transformers = await import('./vendor/transformers.min.mjs');
        } catch (e2) {
          transformers = null;
        }
      }

      if (!transformers || !transformers.pipeline) {
        console.warn('Local transformers library unavailable; falling back to keyword search.');
        isDownloading = false;
        isReady = false;
        isUnavailable = true;
        if (statusCallback) statusCallback(t('search.ai_model_unavailable', 'Local AI search unavailable (using keyword search)'));
        return false;
      }
      
      transformers.env.allowLocalModels = false;
      transformers.env.useBrowserCache = true;

      extractor = await transformers.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
        progress_callback: progressCallback
      });

      if (statusCallback) statusCallback(t('search.ai_model_indexing', 'Indexing your personal vault...'));
      await updateEmbeddings();
      
      isReady = true;
      isUnavailable = false;
      isDownloading = false;
      if (statusCallback) statusCallback(t('search.ai_model_ready', 'AI Search Ready (Local & Private)'));
      return true;
      
    } catch (err) {
      console.error('Failed to init local AI:', err);
      isDownloading = false;
      isUnavailable = true;
      if (statusCallback) statusCallback(t('search.ai_model_failed', 'Failed to load AI model.'));
      return false;
    }
  }

  async function updateEmbeddings() {
    if (!extractor) return;
    const allData = window.MJStorage.getAllItems();
    
    const newCache = [];
    
    allData.braindump.forEach(item => {
      const itemTexts = (Array.isArray(item.items) ? item.items.map(it => it.text || '').join(' ') : '');
      const text = `${item.title || ''} ${item.text || ''} ${itemTexts}`.trim();
      if(text) newCache.push({ id: item.id, type: 'braindump', text, rawItem: item });
    });
    allData.goals.forEach(item => {
      const text = `${item.title || ''} ${item.description || ''} ${item.pitfalls || ''}`.trim();
      if(text) newCache.push({ id: item.id, type: 'goal', text, rawItem: item });
    });
    allData.tasks.forEach(item => {
      const text = `${item.title || ''} ${item.description || ''}`.trim();
      if(text) newCache.push({ id: item.id, type: 'task', text, rawItem: item });
    });
    allData.journal.forEach(item => {
      const text = `${item.title || ''} ${item.content || ''}`.trim();
      if(text) newCache.push({ id: item.id, type: 'journal', text, rawItem: item });
    });

    for (let i=0; i<newCache.length; i++) {
      const output = await extractor(newCache[i].text, { pooling: 'mean', normalize: true });
      newCache[i].vector = output.data;
    }
    
    embeddingsCache = newCache;
  }

  async function search(query) {
    if (!isReady || !query.trim()) return [];
    
    // Embed query
    const output = await extractor(query, { pooling: 'mean', normalize: true });
    const queryVector = output.data;
    
    // Compute cosine similarity
    const results = embeddingsCache.map(item => {
      let score = 0;
      for (let i = 0; i < queryVector.length; i++) {
        score += queryVector[i] * item.vector[i];
      }
      return { ...item, score };
    });
    
    // Sort highest score first
    results.sort((a, b) => b.score - a.score);
    
    // Return anything moderately relevant (score > 0.2)
    return results.filter(r => r.score > 0.2).slice(0, 8);
  }

  async function findRelated(text, excludeId, limit) {
    limit = limit || 3;
    if (!isReady || !text.trim()) return [];

    try {
      const output = await extractor(text, { pooling: 'mean', normalize: true });
      const queryVector = output.data;

      const results = embeddingsCache
        .filter(item => item.id !== excludeId)
        .map(item => {
          let score = 0;
          for (let i = 0; i < queryVector.length; i++) {
            score += queryVector[i] * item.vector[i];
          }
          return { ...item, score };
        })
        .filter(r => r.score > 0.3)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      return results;
    } catch (e) {
      console.warn('findRelated failed:', e);
      return [];
    }
  }

  async function embedText(text) {
    if (!isReady || !extractor) return null;
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return output.data;
  }

  return { 
    initModel, 
    updateEmbeddings,
    search, 
    findRelated,
    embedText,
    get isReady() { return isReady; }, 
    get isDownloading() { return isDownloading; },
    get isUnavailable() { return isUnavailable; }
  };
})();
