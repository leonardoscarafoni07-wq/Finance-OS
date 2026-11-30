# Finance OS 1.9.c · Verifiche eseguite (30/11/2026)

Ambiente: Chrome headless (motore Blink) a 390, 820 e 1280 px, temi chiaro e scuro; server locale; finto Supabase
per la sincronizzazione. **Non verificato su Safari, iPhone, iPad o PWA installata**: in questo ambiente non c'è WebKit.

## Test automatici: 99 superati, 0 falliti (`npm test`)
- Caso Poste (13.800 €, 05/08/2026 → 05/02/2027, 1,75% lordo, 12,5%): interessi netti a scadenza **105,20 €**, valore netto **13.905,20 €**, 40 termini (primo + 39 rinnovi), scadenza finale 05/08/2046, proiezione 40 × 105,20 €.
- Al 30/11/2026: rateo netto teorico 66,89 €, valore teorico 13.866,89 €, riscattabile 13.800,00 €, 67 giorni alla scadenza.
- Valore ufficiale a scadenza applicato al primo termine; rinnovi calcolati come stima; variazione di tasso dal rinnovo.
- Vincolato con bollo 0,20%, composto trimestrale con reinvestimento di capitale e interessi (nessun doppio conteggio), libretto senza scadenza con bollo fisso, rimborso anticipato a tasso ridotto.
- Accrediti: un movimento per scadenza, nessun duplicato, riconciliazione con importo diverso dal previsto.
- Lettura scontrini: testo pulito e testo OCR reale con errori (prezzo illeggibile ricostruito dal totale, cifra sbagliata corretta da quantità × prezzo).
- Pubblicazione: file e chiavi di archiviazione invariati, nuovi file nella cache offline, versioni dei moduli coerenti.

## Prove nel browser
- Portafoglio: inserimento del buono dal modulo, scheda con grafico, avanzamento, scadenze; patrimonio netto invariato dopo l'addebito della sottoscrizione (24.730,00 € prima e dopo); calendario (05/02/2027: liquidazione 105,20 € e rinnovo); previsione a 90 giorni con l'accredito; movimento di sottoscrizione creato.
- Accredito automatico di 3 liquidazioni passate, nessun duplicato dopo più aggiornamenti; accredito manuale con importo diverso; riconciliazione a 112,50 €.
- Scontrini: JPEG, PNG e **HEIC** dalla galleria (HEIC convertita dal decodificatore incluso), anteprime, lettura automatica in circa 7 secondi (6 articoli, somma uguale al totale), salvataggio con creazione della spesa, miniature, schermo intero con foto successiva, pagina Spesa.
- Persistenza: profilo locale → foto ancora presenti dopo ricarica e nuovo accesso; in IndexedDB i dati sono cifrati (non iniziano con la firma JPEG); profilo in localStorage di 3 KB.
- Account sincronizzato: foto caricate cifrate sul server, visibili dopo ricarica e su un secondo dispositivo, eliminazione propagata; con la tabella mancante l'app avvisa e continua a funzionare.
- Aggiornamento: sito 1.8.c con profilo, conto, movimento e foto allegata → pubblicazione della nuova versione sullo stesso indirizzo → dati intatti, service worker `finance-os-studio-190c`, foto spostata nel nuovo archivio (profilo da 122 KB a 5 KB).
- Nessun errore in console; nessuno sforamento orizzontale nelle pagine Dashboard, Portafoglio, Scontrini, Spesa, Calendario, Previsioni, Patrimonio, Movimenti alle tre larghezze, temi chiaro e scuro.

## Non verificato
- Safari su iPhone e iPad, PWA aggiunta alla schermata Home, fotocamera reale, foto HEIC reali da iPhone.
- Supabase reale per la tabella `attachments`: lo script è in SUPABASE-SETUP.md e va eseguito una volta.
- Limiti di dimensione per singolo file su Altervista: i file più grandi sono `vendor/tesseract/*.wasm.js` (3,9 MB) e `vendor/tesseract/lang/ita.traineddata` (3,1 MB).
- Precisione della lettura su scontrini reali: dipende da nitidezza, luce e carta termica; il risultato va sempre controllato.
