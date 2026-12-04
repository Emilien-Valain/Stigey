import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// Client anonyme sans session : pour les lectures et actions publiques
// (catalogue, tunnel de réservation). Ignorer les cookies évite qu'un visiteur
// avec une session expirée (la praticienne, typiquement) déclenche un refresh
// du JWT pendant le rendu : le jeton tout juste émis peut être daté de
// quelques ms « dans le futur » pour PostgREST -> PGRST303 « JWT issued at
// future » et page 500. Les droits sont ceux du rôle anon (RLS *_public_*).
export function createPublicClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
