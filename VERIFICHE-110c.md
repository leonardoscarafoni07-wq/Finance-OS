# Finance OS 1.1.c — Verifiche

Ambiente: Chrome headless (protocollo DevTools) su server locale `npm start`, Node 22.

**Test automatici:** 76/76 (71 precedenti invariati + 5 nuovi in `tests/landing.test.js`: condizioni del hero statico identiche fra CSS e JS, CTA collegate alle tre entrate dell'app, controllo testi, file del service worker esistenti, separatore delle migliaia).

**App, per la prima volta su HTTP reale con Web Crypto vero:** registrazione di un profilo, dati salvati cifrati in `fos.profiles` (iv + cipher, nessun testo in chiaro), uscita verso la home, nuovo accesso con la stessa password: riuscito. Demo: tutte le 21 sezioni aperte senza errori JavaScript. Instradamento `?go=demo|nuovo|accedi`, pulsanti ← Home e Torna al sito verificati.

**Home pubblica:**
- Nessun errore in console a 320, 360, 390, 768, 1024, 1280, 1440, 1920 px; nessun elemento oltre il bordo destro.
- Prova a scatti di rotella (120/240/360 px): ogni frase resta leggibile per 5-7 scatti normali, nessuna saltabile a 360 px.
- Leggibilità sul fotogramma peggiore (testo nascosto, pixel più chiaro sotto il riquadro): contrasto minimo 8,9:1 (soglia 3,5:1). Colori della pagina: testo secondario 6,35:1, etichette 4,88:1, testo sul bottone 8,79:1.
- Movimento ridotto attivato e disattivato a pagina aperta: passaggio alla versione statica e ritorno allo scorrimento. Stesso comportamento ridimensionando la finestra sotto e sopra 720 px. Telefono in orizzontale: versione statica.
- "Tieni premuto" con pressioni reali del mouse: rilascio anticipato torna indietro con dolcezza, pressione completa cifra le righe e mostra il messaggio. Tastiera: Spazio o Invio tenuti premuti.

**Non verificato:** Safari/WebKit e dispositivi fisici, installazione PWA e aggiornamento del service worker in produzione, pubblicazione HTTPS.
