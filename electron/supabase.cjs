// ─── Supabase client for Electron main process ───
// Configure these values from your Supabase project dashboard:
//   Settings → API → Project URL + service_role key
//   (service_role bypasses RLS — safe in Electron main process, never exposed to renderer)

const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://duzzojkwqgkzfxecijha.supabase.co";

// Prefer service_role key (bypasses RLS) — find it in Supabase Dashboard → Settings → API
// Falls back to anon key if SUPABASE_SERVICE_ROLE_KEY is not set
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1enpvamt3cWdremZ4ZWNpamhhIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDYzODA1NCwiZXhwIjoyMDg2MjE0MDU0fQ.LawoLwPeoI_rqlJs7u4TjztfO8Ktka2q6WGyFl7JbG8";
process.env.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1enpvamt3cWdremZ4ZWNpamhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA2MzgwNTQsImV4cCI6MjA4NjIxNDA1NH0.4SRPjdfuHRB93ofm4MKmHY_UNgx3OjemY5Z86yKVups";
const BUCKET_NAME = "samples";

let supabaseClient = null;

/**
 * Lazy-init the Supabase client (ESM dynamic import in CJS context)
 */
async function getSupabase() {
  if (supabaseClient) return supabaseClient;
  const { createClient } = await import("@supabase/supabase-js");
  supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY);
  return supabaseClient;
}

module.exports = { getSupabase, BUCKET_NAME, SUPABASE_URL };
