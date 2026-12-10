import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const hasSupabaseConfig = Boolean(supabaseUrl && supabaseKey);

let client;

export function getSupabase() {
  if (!hasSupabaseConfig) {
    throw new Error("Missing Supabase URL or publishable key. Check .env.local.");
  }

  client ??= createClient(supabaseUrl, supabaseKey);
  return client;
}
