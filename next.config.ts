import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

// Supabase's public signing keys, read once while the site is built. Every sign-in check needs
// them (lib/supabase/sessionUser), and each server that had just started fetched them first, for
// the proxy and again for the page. When Supabase doesn't answer, servers go on fetching them,
// as they do for a key made after the build. After revoking a key in Supabase, deploy again.
async function signingKeys(): Promise<string> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/.well-known/jwks.json`, { signal: AbortSignal.timeout(5000) });
    const { keys } = await res.json() as { keys?: unknown };
    return JSON.stringify(Array.isArray(keys) ? keys : []);
  } catch {
    return "[]";
  }
}

export default async function config(phase: string): Promise<NextConfig> {
  return {
    turbopack: {
      root: __dirname,
    },
    env: { SUPABASE_SIGNING_KEYS: phase === PHASE_PRODUCTION_BUILD ? await signingKeys() : "[]" },
  };
}
