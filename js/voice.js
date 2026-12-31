/* ============================================
 * Voice Module - My Journey
 * Uses Web Speech API for voice-to-text capture
 * ============================================ */
window.Voice = (function() {
  let recognition = null;
  let isRecording = false;

  // Dictation follows the language the app is showing. An Arabic user whose speech
  // went to an English recognizer got unusable text back.
  function recognitionLang() {
    const locale = (typeof window !== 'undefined' && window.I18n && typeof window.I18n.getLocale === 'function')
      ? window.I18n.getLocale()
      : 'en';
    return locale === 'ar' ? 'ar' : 'en-US';
  }

  function init() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognition = new SpeechRecognition();
      recognition.continuous = true; // keep recording until stopped
      recognition.interimResults = true; // return intermediate results
      recognition.lang = recognitionLang();
    } else {
      console.warn('SpeechRecognition API not supported in this browser.');
    }
  }

  function start(onResult, onEnd, onError) {
    if (!recognition) {
      if (onError) onError(new Error('Voice recognition is not supported in this browser.'));
      return;
    }
    
    if (isRecording) {
      stop();
      return;
    }

    isRecording = true;
    // The language can change after init, so it is set again on every start.
    try { recognition.lang = recognitionLang(); } catch (err) {}
    let finalTranscript = '';

    recognition.onresult = (event) => {
      let interimTranscript = '';
      // Only the words finalized by this event are handed to the caller: the editors
      // insert what they are given, so passing the whole transcript again repeats
      // everything already dictated.
      let finalizedNow = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          finalizedNow += event.results[i][0].transcript;
        } else {
          interimTranscript += event.results[i][0].transcript;
        }
      }
      finalTranscript += finalizedNow;
      if (onResult) onResult(finalizedNow, interimTranscript);
    };

    recognition.onerror = (event) => {
      console.error('Voice Error:', event.error);
      isRecording = false;
      if (onError) onError(new Error(`Voice error: ${event.error}`));
    };

    recognition.onend = () => {
      isRecording = false;
      if (onEnd) onEnd(finalTranscript);
    };

    try {
      recognition.start();
    } catch (err) {
      // A recognizer that refuses to start must not leave the app believing it is
      // recording, with the microphone indicator on and nothing arriving.
      isRecording = false;
      console.error('Voice start failed:', err);
      if (onError) onError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  function stop() {
    if (recognition && isRecording) {
      recognition.stop();
      isRecording = false;
    }
  }

  return {
    init,
    start,
    stop,
    get isRecording() { return isRecording; },
    get isSupported() { return !!recognition; }
  };
})();
