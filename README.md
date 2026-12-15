# Scamplayer

Player audio per teatro, come web app installabile (PWA) per tablet Android.

## Stato: v0.3 – interfaccia con audio vero (tappa 1)

- `index.html` è l'interfaccia del bozzetto (Sottofondi, Suoni, Loop, Stacchi, Playlist, scene) collegata al motore audio vero (`engine.js`).
- Il motore segue lo stato dell'interfaccia a ogni tick: avvia e ferma i suoni, applica fader, guadagno, fade in/out, pausa, fade others, loop, e riporta all'interfaccia la posizione reale dell'audio.
- I suoni sotto i 2 minuti vengono decodificati in memoria (partenza immediata, loop senza stacchi), quelli lunghi vanno in streaming (anche ore).
- Il dialogo «Aggiungi» mostra la libreria del tablet per categoria e permette di importare file, una cartella o uno zip (letto a pezzi, ZIP64, nomi di Windows; reimportando salta i file uguali).
- Alla prima apertura, se i canali sono vuoti, i file della libreria vengono messi nei canali secondo la loro cartella.
- Meter reali su canali e mini fader.
- I file audio MPEG Layer II (`.mus` di Digas, `.mpg`, `.mp2`), che il browser non sa leggere, vengono convertiti in WAV all'import, direttamente sul tablet e senza rete (`mp2.js`). I `.mpg` con solo audio vengono estratti dal contenitore; se dentro c'è MP3 si usa così com'è. Per i file aggiunti dal tablet si tiene anche l'originale, che è quello rimandato al Synology.
- All'import dei file MP2 si sceglie il formato: WAV (come prima) oppure Opus 192 o 256 kbit/s (`opus.js`, WebCodecs, circa 8 volte meno spazio). L'Opus è scritto in un file Ogg; i suoni brevi si decodificano interi (e in sottofondo all'apertura del progetto), quelli lunghi vanno in streaming e per loop, forma d'onda e analisi si decodifica solo il tratto che serve. L'ultima scelta viene ricordata. La stessa scelta vale per i `.wav` importati (convertiti in Opus senza tenere l'originale sul tablet), e nel pannello Progetti «Make WAV sounds smaller» converte in Opus i WAV già presenti nel progetto.
- «● Record» nel dialogo Aggiungi registra la voce dal microfono (WAV mono) e la mette nella cartella del canale, come pad Speech. Con la chiave LALAL.AI nelle Opzioni (salvata solo sul dispositivo) si può prima farla pulire da rumore ed eco (API v0 di LALAL.AI, l'unica che accetta richieste dal browser).
- «✎ Text to speech» nel dialogo Aggiungi fa leggere un testo a una voce di Gemini (Google AI Studio, chiave gratuita nelle Opzioni, salvata solo sul dispositivo): 30 voci, intenzioni pronte in italiano divise per categoria (tendina: Teatro, Radio, Eventi e cerimonie, Sport, Fiere e negozi, Scuola e recite, Podcast e video, Segreteria telefonica), indicazione libera e velocità. Il modello si sceglie dall'elenco dei modelli TTS della chiave (i nuovi ricevono lo stile in speech_metadata, i vecchi nel testo); il risultato diventa un pad Speech nella cartella del canale.
- `prova.html` è il banco di prova (latenza con microfono, memoria, streaming).

Playlist: ogni brano viene analizzato (testa e coda, anche file lunghi) per partire al primo suono sopra −40 dB e far partire il successivo quando scende sotto −40 dB, al massimo 30 s prima della fine.

Ancora simulati: forma d’onda e «Ascolta» nell’editor.

## Spostare suoni tra canali

- Si tiene premuto un suono nella coda di un canale (o un pad, in Edit) e lo si trascina sopra un altro canale: al rilascio passa lì e viene tolto dal canale di origine (↶ Undo nel messaggio). Nelle code va prima del suono su cui lo si lascia; lasciato altrove nel canale, l'app chiede se metterlo in cima o in fondo alla coda. Vicino al bordo alto o basso la coda scorre da sola, nei pad sul pad scelto o sul primo libero.
- Con l'opzione «Moving a sound to another channel moves its file too» (attiva di default) anche il file passa nella cartella del canale (M-Beds, Sounds, Loops, Breaks, P-List), così «Save project with all files» lo mette lì.

## Progetti

- Un progetto contiene i suoi suoni, nelle cartelle M-Beds, Sounds, Loops, Breaks, P-List, e i canali con ordine, impostazioni e fader. Le scene non ci sono più: i vecchi progetti con più scene diventano un progetto per scena (i suoni vengono copiati senza occupare spazio due volte).
- Le linguette in alto aprono i progetti; il pannello Progetti (tocco sul nome) apre, rinomina, elimina e crea progetti. Save salva il progetto sul tablet; ↶ ↷ annullano e ripetono le modifiche.
- «Import» (nel pannello e nel dialogo Aggiungi) accetta zip, suoni o un progetto salvato (`.scamplayer.json`). Negli zip le cartelle M-Beds, Sounds, Loops, Breaks, P-List vengono riconosciute anche con il numero davanti (`1.M-Beds`) o con il solo numero (`4` = Breaks), oltre ai vecchi nomi italiani. I suoni fuori da quelle cartelle, e i suoni importati da soli, vanno nella cartella che si sceglie.
- «Save project» esporta solo il file del progetto; «Save project with all files» esporta uno zip `Nome/Nome.scamplayer.json` + le cinque cartelle con i suoni, che reimportato ricrea tutto.
- Nel dialogo Aggiungi si possono prendere suoni da un altro progetto: vengono copiati in quello aperto.

## Struttura delle cartelle sul NAS

```
Scamplayer\
  Progetti\
    Spettacolo Test\
      1.M-Beds\  2.Sounds\  3.Loops\  4.Breaks\  5.P-List\
```

## File

- `index.html`, `style.css`, `engine.js`: l'app
- `mp2.js`: decoder MP2 per i file `.mus` / `.mpg`
- `opus.js`: conversione in Opus (Ogg) e decodifica a tratti
- `sw.js`: cache per l'uso offline
- `manifest.webmanifest`, `icons/`: installazione sulla schermata Home

Nessuna dipendenza e nessuna build: si pubblica la cartella così com'è su un hosting statico con https.
