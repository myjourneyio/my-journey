/* ============================================
 * Supabase Client — My Journey
 * Initializes the Supabase connection
 * ============================================ */
window.SupabaseClient = (function() {
  const SUPABASE_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co';
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5pa2dhcWJ0dWFodG5jYnVqZ3NuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk5ODUyMzAsImV4cCI6MjEwNTU2MTIzMH0.HXjdATQLyI_La2G7Ice0uKaeTB0CpIkcSgnlRVIUyDo';

  // The app must boot fully offline. If the CDN script did not load, skip the client.
  let client = null;
  try {
    if (typeof supabase !== 'undefined' && supabase && typeof supabase.createClient === 'function') {
      client = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    }
  } catch (err) {
    client = null;
  }

  return {
    client: client,
    available: !!client
  };
})();
