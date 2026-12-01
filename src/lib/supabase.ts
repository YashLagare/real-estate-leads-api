import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";

let cachedClient: SupabaseClient | null = null;

/**
 * Returns a server-only Supabase client authenticated with the service role key.
 * Initialized lazily so builds do not fail when runtime env vars are absent.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new AppError(
      500,
      "SERVER_MISCONFIGURED",
      "Supabase environment variables are not configured"
    );
  }

  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cachedClient;
}
