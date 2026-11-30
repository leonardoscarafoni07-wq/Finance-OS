# Finance OS 1.2.c · Attivare gli account sincronizzati (Supabase)

Progetto: `https://fxoyhxjjpdasyektqnto.supabase.co` (già scritto in `src/cloud-config.js` e nella CSP di `index.html`).
Servono 4 passi, circa 10 minuti, tutti dal sito supabase.com.

## 1. Crea la tabella (SQL Editor)

Supabase → il tuo progetto → **SQL Editor** → **New query** → incolla tutto il blocco qui sotto → **Run**.

```sql
-- Finance OS 1.2.c · una "cassaforte" cifrata per account.
-- Il server conserva solo dati già cifrati sul dispositivo: salt, iv, testo cifrato, revisione.
create table if not exists public.vaults (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  salt       text not null check (length(salt) between 16 and 64),
  iv         text not null check (length(iv) between 12 and 64),
  cipher     text not null check (length(cipher) < 10000000),
  revision   bigint not null default 1 check (revision > 0),
  device     text check (length(device) <= 60),
  updated_at timestamptz not null default now()
);

alter table public.vaults enable row level security;

-- Ognuno vede e modifica solo la propria riga.
drop policy if exists "vault: leggi il tuo"   on public.vaults;
drop policy if exists "vault: crea il tuo"    on public.vaults;
drop policy if exists "vault: aggiorna il tuo" on public.vaults;
drop policy if exists "vault: elimina il tuo" on public.vaults;
create policy "vault: leggi il tuo"    on public.vaults for select to authenticated using ((select auth.uid()) = user_id);
create policy "vault: crea il tuo"     on public.vaults for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "vault: aggiorna il tuo" on public.vaults for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "vault: elimina il tuo"  on public.vaults for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.vaults from anon;
grant select, insert, update, delete on public.vaults to authenticated;

-- "Elimina account online" dalle Impostazioni dell'app (diritto alla cancellazione, GDPR).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
```

Deve comparire "Success. No rows returned".

## 2. Email di conferma: scegli una delle due strade

Il servizio email incluso in Supabase **manda email solo ai membri del tuo team Supabase** (massimo poche all'ora). Per gli altri utenti la conferma non arriverebbe mai.

- **Strada semplice (consigliata per iniziare):** Authentication → **Sign In / Providers** → **Email** → disattiva **Confirm email** → Save. La registrazione entra subito. I dati restano protetti lo stesso, perché sono cifrati con la password.
- **Strada completa:** Authentication → **Emails** → **SMTP Settings** → attiva un SMTP tuo (Resend, Brevo e simili hanno piani gratuiti, serve un dominio tuo). Lascia **Confirm email** attivo.

Lascia i **requisiti password** predefiniti (Authentication → Sign In / Providers → Email). L'app invia a Supabase una password derivata di 44 caratteri, non la password vera.

## 3. Indirizzi di ritorno

Authentication → **URL Configuration**:
- **Site URL:** `https://chiaraagostini07.github.io/Finance-OS/finance-os-web/`
- **Redirect URLs:** aggiungi lo stesso indirizzo, più `http://localhost:8080/` se provi in locale.

Serve al link dell'email di conferma: riporta l'utente sull'app, che mostra "Email confermata. Ora accedi".

## 4. Incolla la chiave pubblica

Supabase → **Project Settings → API Keys**. Copia la **Publishable key** (`sb_publishable_...`), oppure, nei progetti più vecchi, la chiave **anon public** (`eyJ...`).
Aprila in `src/cloud-config.js` e incollala tra gli apici:

```js
export const SUPABASE_KEY = 'sb_publishable_...';
```

Non usare mai la chiave **secret** o **service_role**: quella dà pieni poteri sul database e non deve finire nel sito.

Carica i file su GitHub e premi **Ctrl+Shift+R** sul sito.

## Come funziona la sicurezza

- Dalla password si ricavano due valori indipendenti (PBKDF2-SHA-256, 210.000 iterazioni ciascuno): uno serve per entrare nell'account e viene inviato a Supabase; l'altro è la chiave AES-GCM a 256 bit, che **non lascia mai il dispositivo**.
- Il server riceve solo testo cifrato. Chi ha accesso al database (incluso chi lo amministra) non può leggere conti, movimenti o importi.
- **La password non si può recuperare.** Se la perdi, i dati online restano illeggibili per sempre. Tieni un backup cifrato (Impostazioni → Backup cifrato).
- Ogni scrittura porta un numero di revisione. Se due dispositivi modificano i dati nello stesso momento, il secondo vede "Due versioni diverse" e sceglie quale tenere: niente viene sovrascritto di nascosto.

## Limiti del piano gratuito Supabase

500 MB di database, 50.000 utenti attivi al mese. **Il progetto va in pausa dopo 1 settimana senza attività**: basta riattivarlo dal pannello, oppure passare al piano Pro.

## 1.9.c · Foto degli scontrini sincronizzate

**Già fatto il 30/11/2026** sul progetto `fxoyhxjjpdasyektqnto`: la tabella `public.attachments` esiste con RLS attiva e 4 regole. Lo script resta qui come riferimento o per un nuovo progetto.

Le foto sono cifrate sul dispositivo con la stessa chiave del profilo: il server riceve solo dati illeggibili.
Supabase → progetto → **SQL Editor** → **New query** → incolla → **Run**. Lo script si può rieseguire senza danni.

```sql
create table if not exists public.attachments (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_.-]{1,160}$'),
  iv text not null check (length(iv) between 12 and 40),
  data text not null check (octet_length(data) <= 6000000),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  bytes integer not null check (bytes > 0 and bytes <= 4500000),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.attachments enable row level security;
drop policy if exists "attachments_select_own" on public.attachments;
drop policy if exists "attachments_insert_own" on public.attachments;
drop policy if exists "attachments_update_own" on public.attachments;
drop policy if exists "attachments_delete_own" on public.attachments;
create policy "attachments_select_own" on public.attachments for select to authenticated using ((select auth.uid()) = user_id);
create policy "attachments_insert_own" on public.attachments for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "attachments_update_own" on public.attachments for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "attachments_delete_own" on public.attachments for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.attachments from anon;
grant select, insert, update, delete on public.attachments to authenticated;
```

Senza questa tabella l'app funziona lo stesso: le foto restano cifrate sul dispositivo e la pagina Scontrini
mostra “sincronizzazione foto non attiva sul server”. Quando la tabella esiste, le foto in attesa partono da sole.
Eliminando l'account (funzione `delete_my_account`) le foto vengono cancellate in automatico (`on delete cascade`).
Spazio: il piano gratuito ha 500 MB di database; una foto di scontrino occupa circa 0,2–0,6 MB.
