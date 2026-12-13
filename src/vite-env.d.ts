/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

// Costante iniettata dal define di Vite (vite.config.ts) leggendo package.json.
declare const __APP_VERSION__: string

interface ImportMetaEnv {
  /** URL del progetto Supabase della classe d'ascolto (pubblico). */
  readonly VITE_SUPABASE_URL?: string
  /** Chiave pubblicabile di Supabase (pubblica per progetto; i dati li protegge la RLS). */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
}
