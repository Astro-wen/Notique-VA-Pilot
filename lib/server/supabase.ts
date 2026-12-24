import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "@/lib/config";
import { UNAVAILABLE, logDetail } from "./log";

let cached: SupabaseClient | null = null;

/** A setting this server needs is missing. The person reads that Notique is not available, the log names the setting. */
export class ConfigError extends Error {
  constructor(detail: string) {
    super(UNAVAILABLE);
    logDetail("configuration", detail);
  }
}

/** Server-only client using the secret key. Never import this from client code. */
export function db(): SupabaseClient {
  if (cached) return cached;
  const url = SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new ConfigError(url ? "SUPABASE_SECRET_KEY is not set" : "NEXT_PUBLIC_SUPABASE_URL is not set");
  }
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}

export const BUCKET = "files";
