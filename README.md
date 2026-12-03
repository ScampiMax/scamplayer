# Scamplayer

Player audio per teatro, come web app installabile (PWA) per tablet Android.

## Stato: prototipo di prova (v0.2)

Serve a verificare sul tablet (Realme 11") le cose che decidono se la strada web regge:

- **Import** di file, di un'intera cartella di spettacolo o di uno **zip** della cartella (anche da Synology Drive o USB). I file vengono copiati nella memoria dell'app (IndexedDB) e restano disponibili offline. Lo zip viene letto a pezzi, senza caricarlo tutto in memoria (supporta anche ZIP64 oltre 4 GB e i nomi degli zip di Windows). Reimportando, i file uguali vengono saltati e quelli cambiati aggiornati.
- **Due modi di riproduzione**: file sotto i 2 minuti decodificati in memoria (partenza immediata, loop perfetto), file lunghi in streaming (anche di ore, poca memoria).
- **Fade in / fade out**, pausa con fade, ripresa, spostamento con la barra, loop, STOP ALL.
- **Latenza**: valori dichiarati dal browser e misura reale andata e ritorno con il microfono.
- **Memoria**: spazio usato e disponibile, richiesta di memoria persistente.
- **Schermo sempre acceso** (Wake Lock) e funzionamento offline (service worker).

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
