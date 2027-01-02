/* ============================================
 * Plugins Module - My Journey
 * Manages external integrations (Weather, Export, etc.)
 * ============================================ */
window.Plugins = (function() {
  const PLUGINS_KEY = 'mj_plugins_config';

  function getLocalDateStr(d = new Date()) {
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(d);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(d);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(d);
    }
    const date = (d instanceof Date) ? d : (d ? new Date(d) : new Date());
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  
  let config = {
    weatherEnabled: false
  };

  function init() {
    loadConfig();
    
    // Bind UI
    const weatherToggle = document.getElementById('plugin-toggle-weather');
    const weatherConfig = document.getElementById('plugin-weather-config');
    const exportBtn = document.getElementById('plugin-export-md');

    if (weatherToggle) {
      weatherToggle.checked = config.weatherEnabled;
      weatherConfig.style.display = config.weatherEnabled ? 'block' : 'none';

      weatherToggle.addEventListener('change', (e) => {
        config.weatherEnabled = e.target.checked;
        weatherConfig.style.display = config.weatherEnabled ? 'block' : 'none';
        saveConfig();
        
        if (config.weatherEnabled) {
          // Request permission early
          if ("geolocation" in navigator) {
            navigator.geolocation.getCurrentPosition(() => {
              window.App.showToast('Weather plugin activated!', 'success');
            }, (err) => {
              window.App.showToast('Location access denied. Weather plugin needs location.', 'error');
              weatherToggle.checked = false;
              config.weatherEnabled = false;
              weatherConfig.style.display = 'none';
              saveConfig();
            });
          }
        }
      });
    }

    if (exportBtn) {
      exportBtn.addEventListener('click', exportToObsidian);
    }

    const exportJsonBtn = document.getElementById('plugin-export-json');
    if (exportJsonBtn) {
      exportJsonBtn.addEventListener('click', () => {
        const target = document.getElementById('export-btn');
        if (target) target.click();
      });
    }
  }

  function loadConfig() {
    try {
      const saved = localStorage.getItem(PLUGINS_KEY);
      if (saved) {
        config = { ...config, ...JSON.parse(saved) };
      }
    } catch (e) {
      console.error('Failed to load plugins config', e);
    }
  }

  function saveConfig() {
    localStorage.setItem(PLUGINS_KEY, JSON.stringify(config));
  }

  async function exportToObsidian() {
    if (!window.JSZip || !window.saveAs) {
      window.App.showToast('Export libraries are loading, please try again in a second.', 'error');
      return;
    }

    window.App.showToast('Preparing ZIP file...', 'success');
    
    const zip = new JSZip();
    
    // Braindump Folder
    const braindumpFolder = zip.folder("Brain_Dump");
    const braindumps = window.Backup.exportableNotes();
    braindumps.forEach(b => {
      // Create a safe filename
      const title = b.title ? b.title.replace(/[^a-z0-9]/gi, '_').toLowerCase() : 'untitled';
      const date = b.createdAt ? getLocalDateStr(b.createdAt) : getLocalDateStr();
      const filename = window.Backup.markdownFilename(braindumpFolder, `${date}_${title}_${b.id.substring(0,4)}`);
      
      // Convert HTML back to basic Markdown (very rough conversion for now)
      let text = '';
      if (b.type === 'checklist' && Array.isArray(b.items)) {
        text = b.items.map(it => `- [${it.completed ? 'x' : ' '}] ${it.text || ''}`).join('\n');
      } else {
        text = (b.text || '')
          .replace(/<p><br><\/p>/g, '\n\n')
          .replace(/<p>(.*?)<\/p>/g, '$1\n\n')
          .replace(/<strong>(.*?)<\/strong>/g, '**$1**')
          .replace(/<em>(.*?)<\/em>/g, '*$1*')
          .replace(/<br>/g, '\n')
          .replace(/<[^>]*>?/gm, ''); // strip remaining HTML
      }
      
      const content = `---\nid: ${b.id}\ndate: ${date}\ntags: [braindump${b.pinned ? ', pinned' : ''}]\n---\n\n# ${b.title || 'Thought'}\n\n${text}`;
      braindumpFolder.file(filename, content);
    });

    // Journal Folder
    const journalFolder = zip.folder("Journal");
    const journals = window.MJStorage.getData('mj_journal') || [];
    journals.forEach(j => {
      const title = j.title ? j.title.replace(/[^a-z0-9]/gi, '_').toLowerCase() : 'entry';
      const date = j.date;
      const filename = window.Backup.markdownFilename(journalFolder, `${date}_${title}`);
      
      let tags = j.tags ? j.tags.map(t => t.text).join(', ') : '';
      const content = `---\ndate: ${date}\nmood: ${j.mood}\ntags: [journal, ${tags}]\n---\n\n# ${j.title || 'Journal Entry'}\n\n${j.content}`;
      journalFolder.file(filename, content);
    });

    // Generate and download
    zip.generateAsync({type:"blob"}).then(function(content) {
        window.saveAs(content, "MyJourney_Export.zip");
        window.App.showToast('Export successful!', 'success');
    });
  }

  // Exposed API for other modules to use
  async function appendContextToNote(text) {
    let context = '';
    
    if (config.weatherEnabled) {
      try {
        const pos = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
        });
        
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${pos.coords.latitude}&longitude=${pos.coords.longitude}&current_weather=true`);
        const data = await res.json();
        const weather = data.current_weather;
        
        // Convert WMO code to condition text
        const wmo = weather.weathercode;
        let condition = 'Cloudy';
        if (wmo === 0) condition = 'Clear';
        else if (wmo < 40) condition = 'Partly Cloudy';
        else if (wmo < 70) condition = 'Rain';
        else if (wmo < 80) condition = 'Snow';
        else condition = 'Thunderstorm';

        context += `\n\n> *Weather: ${weather.temperature}°C, ${condition}*`;
      } catch (err) {
        console.warn('Weather plugin failed to fetch context', err);
      }
    }

    return text + context;
  }

  return { init, appendContextToNote };
})();
