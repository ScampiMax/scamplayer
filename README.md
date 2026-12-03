# Scamplayer

Player audio per teatro, come web app installabile (PWA) per tablet Android.

## Stato: v0.3 – interfaccia con audio vero (tappa 1)

- `index.html` è l'interfaccia del bozzetto (Sottofondi, Suoni, Loop, Stacchi, Playlist, scene) collegata al motore audio vero (`engine.js`).
- Il motore segue lo stato dell'interfaccia a ogni tick: avvia e ferma i suoni, applica fader, guadagno, fade in/out, pausa, fade others, loop, e riporta all'interfaccia la posizione reale dell'audio.
- I suoni sotto i 2 minuti vengono decodificati in memoria (partenza immediata, loop senza stacchi), quelli lunghi vanno in streaming (anche ore).
- Il dialogo «Aggiungi» mostra la libreria del tablet per categoria e permette di importare file, una cartella o uno zip (letto a pezzi, ZIP64, nomi di Windows; reimportando salta i file uguali).
- Alla prima apertura, se i canali sono vuoti, i file della libreria vengono messi nei canali secondo la loro cartella.
- Meter reali su canali e mini fader.
- `prova.html` è il banco di prova (latenza con microfono, memoria, streaming).

Playlist: ogni brano viene analizzato (testa e coda, anche file lunghi) per partire al primo suono sopra −40 dB e far partire il successivo quando scende sotto −40 dB, al massimo 30 s prima della fine.

Ancora simulati: forma d'onda e «Ascolta» nell'editor, import/export dei progetti dal pannello scene.

## Struttura delle cartelle sul NAS

```
Scamplayer\
  Progetti\
    Spettacolo Test\
      Sottofondi\  Suoni\  Loop\  Stacchi\  Playlist\
```

Con «+ Cartella» si sceglie la cartella dello spettacolo, con «+ Zip» uno zip che la contiene: le sottocartelle Sottofondi, Suoni, Loop, Stacchi, Playlist diventano le categorie, ovunque si trovino nel percorso.

## File

- `index.html`, `style.css`, `app.js`: l'app
- `sw.js`: cache per l'uso offline
- `manifest.webmanifest`, `icons/`: installazione sulla schermata Home

Nessuna dipendenza e nessuna build: si pubblica la cartella così com'è su un hosting statico con https.
