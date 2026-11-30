// Finance OS 1.2.c · configurazione dell'account sincronizzato (Supabase).
// L'indirizzo del progetto e la chiave pubblica ("anon" o "publishable") NON sono segreti:
// sono pensati per stare nel sito. La sicurezza viene dalle regole RLS del database
// e dal fatto che i dati arrivano al server già cifrati.
// Dove trovarli: Supabase → Project Settings → API Keys.
export const SUPABASE_URL = 'https://fxoyhxjjpdasyektqnto.supabase.co';
export const SUPABASE_KEY = ''; // ← incolla qui la chiave "anon public" (eyJ...) o "publishable" (sb_publishable_...)
