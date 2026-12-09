/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly SUPABASE_URL?: string;
  readonly SUPABASE_ANON_KEY?: string;
  readonly DISPLAY_TIMEZONE?: string;
  // Legacy names, kept so an older .env file still works.
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_DISPLAY_TIMEZONE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
