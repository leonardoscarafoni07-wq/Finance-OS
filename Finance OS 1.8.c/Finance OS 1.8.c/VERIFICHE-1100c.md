# Finance OS 1.10.c · Verifiche eseguite (30/11/2026)

Ambiente: Chrome headless (motore Blink), anche con identità iPhone simulata (390 px, touch, user agent di Safari iOS),
server locale, finto Supabase per le prove su due dispositivi, database Supabase reale per le regole di accesso.

## Test automatici: 112 superati, 0 falliti (`npm test`)
Contabilità scontrini (saldo, budget, sconti, duplicati, modifica, eliminazione, collegamenti), lettura del testo,
assistente, rendimento programmato, regressione delle versioni precedenti, coerenza dei file pubblicati.

## Prove nel browser, flusso completo (esito reale)
| Prova | Esito |
|---|---|
| Foto HEIC da “fotocamera” su iPhone simulato | Convertita e letta in circa 5 s |
| Dati estratti | Esercente, data, ora 18:42, totale 25,00 €, pagamento Carta, 7 articoli, categoria Alimentari |
| Dato incerto | Segnalato (somma degli articoli diversa dal totale) e non corretto in silenzio |
| Scontrino da 25,00 € confermato | Saldo da 1.000,00 € a 975,00 € (−25,00 € esatti) e un solo movimento −25,00 € |
| Panoramica | Uscite 25,00 €, Liquidità 975,00 € |
| Budget | Alimentari aggiornato (demo: da 220,00 € a 245,00 €) |
| Spesa | Scontrino e 7 prodotti visibili, risparmio da sconti 0,30 € |
| Assistente | Risposte corrette su Esselunga, prezzo del parmigiano e saldo |
| Stesso scontrino caricato di nuovo | Bloccato con avviso; nessun secondo movimento |
| Uscita già registrata a mano (12,34 €) | Proposto e fatto il collegamento; nessun nuovo addebito |
| Modifica a 27,50 € e poi di nuovo a 25,00 € | Saldo −2,50 € e poi ripristinato |
| Logout e login | Schede e foto presenti |
| Secondo dispositivo (computer) | Scontrini presenti, foto scaricata e decifrata, schermo intero funzionante |
| Eliminazione dal secondo dispositivo con l'uscita | Saldo +25,00 €, foto rimossa dal server |
| Utente diverso | 0 foto visibili; senza login HTTP 401 |
| Aggiornamento 1.8.c → 1.9.c → 1.10.c | Dati intatti; avviso “scontrino senza uscita” e registrazione successiva (saldo −18,00 €) |
| Larghezze 390/820/1280 px, tema chiaro e scuro | Nessuno sforamento, nessun errore in console |

## Database Supabase reale (progetto fxoyhxjjpdasyektqnto)
Tabella `public.attachments` creata con RLS attiva e 4 regole. Prova in transazione annullata: l'utente A vede la
propria foto; l'utente B ne vede 0, ne cancella 0, ne modifica 0; il ruolo anonimo riceve “permission denied”.
Le foto sul server sono comunque cifrate con la chiave del profilo, che non lascia il dispositivo.

## Non verificato
- Safari reale su iPhone e iPad e PWA installata nella schermata Home: qui non c'è WebKit. Il codice usa solo
  funzioni supportate da Safari 15 o successivi (IndexedDB, Web Crypto, createImageBitmap, WebAssembly).
- Sincronizzazione completa con il Supabase reale dal browser: da questo ambiente il server non è raggiungibile;
  verificate tabella e regole direttamente nel database e il flusso completo con il server di prova.
- Precisione su scontrini reali molto rovinati: dipende dalla foto; i dati incerti vengono sempre segnalati.
- Limiti di dimensione per singolo file su Altervista (i file più grandi in `vendor/` pesano circa 4 MB).
