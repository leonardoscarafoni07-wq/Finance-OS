# Finance OS 1.3.c — Verifiche

Ambiente: Chrome headless in italiano, server locale `npm start`, Node 22.

**Test automatici:** 83/83 (tutti i precedenti, palette aggiornata a 17 colori, 2 nuovi test per la 1.3.c).

**App**
- Tutte le 21 sezioni aperte in demo, tema chiaro e scuro: nessun errore JavaScript, nessuno scorrimento orizzontale.
- Telefono 390 px: navigazione, panoramica e moduli leggibili, nessun elemento oltre il bordo.
- Account sincronizzato contro un server di prova con le stesse API di Supabase, su due browser separati: registrazione, salvataggio, il secondo dispositivo riceve i dati, nessun testo in chiaro sul server.

**Home**
- Larghezze 320, 360, 768, 1024, 1280, 1440, 1920: nessun elemento oltre il bordo, nessun errore.
- Prova a scatti di rotella: ogni frase resta leggibile per 5-6 scatti normali.
- Movimento ridotto e ridimensionamento a pagina aperta: passaggio dal vivo fra versione animata e statica.
- Calcolatore del risparmio: cursori e risultato corretti (500 € al mese, 10 anni, 3%: 69.871 €).
- Testi: nessun trattino lungo, nessuna parola stock.

**Non verificato:** Safari e telefoni fisici, Supabase reale da questo ambiente, installazione PWA in produzione.
