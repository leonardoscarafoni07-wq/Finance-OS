# Finance OS Mobile · 0.1.0 — alpha di sviluppo

Base: Finance OS 1.8.c, snapshot ZIP fornito. Android e iOS con Capacitor 8. Nessun costo di licenza per la build locale. Non è un APK o un IPA già compilato. Nessuna modifica al sito o a Supabase è stata eseguita.

## Avvio rapido

1. Estrai la cartella `Finance-OS-Mobile` (non eseguire i comandi dentro lo ZIP).
2. Installa Node.js 22 LTS o superiore: https://nodejs.org/
3. Apri un terminale nella cartella `Finance-OS-Mobile`, quella con `package.json` e `capacitor.config.json`.
4. Esegui:

```sh
npm install
npm test
```

### Android (Windows, macOS)

Installa Android Studio 2025.2.1 o successivo da https://developer.android.com/studio e completa la configurazione dell'SDK (API 36, strumenti di build e platform tools). Poi:

```sh
npm run android:setup
```

Il comando prepara gli asset, crea `android/` se manca, sincronizza e apre Android Studio. Una volta completata la sincronizzazione Gradle, seleziona un emulatore o un telefono con debug USB e premi Run. Per creare un APK debug: `android/gradlew assembleDebug` da Android Studio oppure dalla directory `android` esegui `gradlew.bat assembleDebug` (Windows) / `./gradlew assembleDebug` (Mac/Linux). Il risultato è `android/app/build/outputs/apk/debug/app-debug.apk`. Il debug APK non è un pacchetto da pubblicare sul Play Store.

### iOS (Mac)

Installa Xcode 26 o successivo da Mac App Store, avvialo e completa il setup. Se necessario `xcode-select --install`. Poi:

```sh
npm run ios:setup
```

Il comando crea `ios/` con Swift Package Manager, genera le risorse e apre Xcode. Seleziona un simulatore e premi Run; per un iPhone fisico configura Signing & Capabilities con il tuo Apple ID (Personal Team per test locali; provisioning limitato). Prima di distribuire, aggiungi il file `ios-support/PrivacyInfo.xcprivacy` al target App in Xcode, verificando Target Membership e Copy Bundle Resources; è un frammento iniziale per Filesystem, non una dichiarazione privacy completa. Verifica le ulteriori richieste delle dipendenze effettivamente installate e di Apple.

### Anteprima sul computer

`npm run preview` apre un server locale su http://localhost:8080. Le API native non sono attive nella preview. L'app ha la stessa base di codice; il test su simulatore e telefono resta necessario.

## Test gratuiti Android anche via GitHub Actions

Alternativa ad Android Studio per ottenere un APK debug: carica l'intera cartella `Finance-OS-Mobile` nella root del repository condiviso (il nome è intenzionalmente diverso da `Finance OS 1.8.c`, così il workflow AlterVista esistente non si attiva su questa cartella). Poi crea separatamente il file `.github/workflows/android-debug.yml` nella root del repository, copiando il contenuto di `ci/android-debug.yml`. Non toccare il workflow `deploy-altervista.yml`. Avvia Finance OS Mobile - APK debug dalla scheda Actions, branch main. Se il job riesce, scarica l'artifact Finance-OS-Android-debug. Questa automazione non è installata e non è stata eseguita in ambiente GitHub. Non usa i Secrets FTP. La build debug è destinata al test, non alla distribuzione stabile. Non pubblicare chiavi di firma o credenziali.

## Architettura e adattamenti

- `web/`: snapshot originale (include test e documentazione; non viene pubblicato come sito).
- `native/`: bridge nativo, verifica disponibilità WebCrypto prima di avviare l'app, schermatura visiva al passaggio in background, condivisione file tramite API native.
- `scripts/prepare-web.mjs`: copia le risorse in `www/`, prepara l'entry point diretto sulla schermata di login sincronizzato, imposta la conferma email sull'indirizzo HTTPS pubblico, evita di registrare il service worker e mantiene il sito di presentazione come pagina interna `landing.html`.
- `assets/`: icone e splash screen ricavati dal marchio esistente.
- `capacitor.config.json`: identificativo provvisorio `org.altervista.financeos.mobile`. Confermarlo prima della prima pubblicazione: cambiarlo dopo crea un'app diversa.
- `npm run sync`: rigenera la parte web e sincronizza i progetti nativi già creati. Per le nuove versioni sostituisci lo snapshot `web/` con la nuova release, poi verifica che le patch siano ancora applicabili. Non pubblicare `www/` su AlterVista.

## Prima prova con account fittizi

- Avvio a freddo Android / iOS; verifica crypto.subtle e interfaccia anche con tastiera, notch, caratteri grandi.
- Accedi con account di prova già registrato; verifica saldo, movimenti, budget, obiettivi e portafoglio. Crea un movimento fittizio, verifica sul sito e viceversa. Prova il conflitto di modifiche su due dispositivi.
- Supabase Authentication > URL Configuration: verifica che `https://financeos.altervista.org/app.html` sia ammesso. La conferma email apre il browser; dopo la conferma torna manualmente nell'app e accedi. Non disattivare la conferma email per aggirare un problema di configurazione. Non sostituire la publishable key con una secret o service_role.
- Prova accesso offline dopo primo accesso online, riapertura app, aggiornamento della build, esportazione e ripristino backup cifrato, import CSV.
- Prova uscita, sfondo/riapertura, condivisione file. La schermatura web non garantisce di coprire lo screenshot del selettore app del sistema operativo: serve verifica e protezione nativa aggiuntiva. File esportati vengono temporaneamente salvati nella cache app e rimossi al successivo avvio; file in chiaro richiedono conferma, ma potrebbero restare nella cache o nella destinazione di condivisione. Non esportare dati reali durante il test.
- Verifica l'isolamento RLS con due account e il flusso di eliminazione account. Il progetto usa la configurazione Supabase esistente; nessun controllo live delle policy è stato eseguito. Le chiavi e il modello di cifratura non sono stati cambiati.

## Prima degli store

Biometria, notifiche, protezione nativa screenshot, storage locale durevole, deep link nativi, audit, privacy policy, termini, informativa cancellazione dati (anche URL pubblico se richiesto), dichiarazioni dati e servizi finanziari, accessibilità, firma release, verifica requisiti API/SDK e revisione store sono ancora da completare. Le app non si aggiornano automaticamente quando pubblicate il sito: richiedono nuove build native. Non usare dati finanziari reali nella alpha. Verificare anche la compatibilità di WebCrypto e CORS nelle WebView reali e la privacy del database. Nessun account sviluppatore a pagamento serve per questa fase.

## Verifiche eseguite

83 test esistenti + 1 test di preparazione mobile: 84/84 superati. Controllo sintattico dei nuovi script e delle copie app.js/cloud.js superato; preparazione dei file web completata. `npm install` non eseguibile nell'ambiente di preparazione per assenza di accesso al registry npm: bundle esbuild, generazione progetti nativi, APK e build iOS NON verificati. Il manifest privacy è preliminare. Il workflow CI è un modello da collaudare.
