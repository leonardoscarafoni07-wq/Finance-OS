# Finance OS 1.2.c — Verifiche

Ambiente: Chrome headless su due profili browser separati (due "dispositivi"), contro un server di prova che riproduce le API di Supabase usate dall'app (registrazione, accesso, rinnovo token, tabella `vaults` con filtro di revisione, cancellazione account). Il progetto Supabase reale non era raggiungibile da qui: la prova finale va fatta dopo `SUPABASE-SETUP.md`.

**Test automatici:** 76/76 (71 precedenti + 5 nuovi in `tests/cloud.test.js`).

**Prova a due dispositivi, tutto superato:**
- Registrazione con conferma email: messaggio "controlla l'email"; accesso prima della conferma rifiutato con messaggio chiaro; il link di conferma riporta all'app con "Email confermata". Link scaduto: messaggio d'errore. Registrazione senza conferma: accesso immediato.
- Sul server: password ricevuta diversa da quella vera (44 caratteri derivati); nessun testo in chiaro nella tabella (nomi dei conti assenti).
- Dispositivo A crea un conto → dispositivo B accede e lo vede. B aggiunge un conto → A lo riceve tornando sulla scheda.
- Password sbagliata: "Email o password non corrette".
- A senza rete aggiunge un conto ("Senza rete: salvato su questo dispositivo"), B intanto ne aggiunge un altro. A torna online: compare "Due versioni diverse"; scelta "Tieni questo dispositivo" → B riceve la versione di A.
- Token scaduti: rinnovo automatico, salvataggio riuscito.
- Profilo sincronizzato aperto come profilo locale: bloccato con messaggio.
- Accesso senza rete con la copia locale cifrata: riuscito.
- Elimina account online: account e dati cancellati dal server e dal dispositivo.
- Nessun errore JavaScript.

**Non verificato:** progetto Supabase reale (serve la chiave), Safari/WebKit, telefoni fisici.
