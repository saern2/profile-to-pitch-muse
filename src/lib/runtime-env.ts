// The Supabase URL and publishable key are public values that Vite bakes into the build
// (VITE_SUPABASE_*). Lovable's hosting also provides them to the server at run time; a plain
// Node host (Hostinger) may not. This fills the server-side names from the baked values when
// they are missing, so the same code runs on both. No secret is handled here.
//
// It is a function, not a bare side-effect import: package.json sets "sideEffects": false, so
// an import that is never called is removed from the build.
export function ensureServerEnv(): void {
  if (typeof process === "undefined" || !process.env) return;
  const baked: Record<string, string | undefined> = {
    SUPABASE_URL: import.meta.env["VITE_SUPABASE_URL"],
    SUPABASE_PUBLISHABLE_KEY: import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  };
  for (const [name, value] of Object.entries(baked)) {
    try {
      if (value && !process.env[name]) process.env[name] = value;
    } catch {
      // read-only environment: the host already manages these values
    }
  }
}
