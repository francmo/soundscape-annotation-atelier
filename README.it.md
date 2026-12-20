# Soundscape Annotation Atelier

Una web app per annotare a orecchio soundscape, field recording e musica elettroacustica, con un vocabolario controllato, una notazione originale ed esportazioni in JSON, PDF e IIIF.

**[Apri l'app](https://atelier.francescomariano.art/)** | [Changelog](CHANGELOG.md) (in inglese) | [English version](README.md)

**Su questo ramo, la classe d'ascolto condivisa.** Un docente apre una classe su una registrazione e ne dà il codice di sei caratteri. Gli studenti entrano con un soprannome e lo stesso file audio, e ciascuno vede arrivare dal vivo le annotazioni degli altri sulla forma d'onda. L'app pubblicata nasce da `main`, quindi la classe vive solo qui.

**Dove vanno i dati.** L'audio resta sul dispositivo di ciascuno. Supabase conserva titolo e codice della classe, impronta del file audio, identificativi anonimi, soprannomi, date e annotazioni con le note. Le regole di accesso per riga li fanno leggere ai soli partecipanti della classe. Entrando si condividono anche le annotazioni già presenti nel progetto aperto. La chiusura di una classe cancella subito le sue annotazioni, ed entro due giorni la classe coi soprannomi. Una classe lasciata aperta e gli identificativi anonimi che nessuno usa più si cancellano dopo 30 giorni. Lo schema e le regole sono in [`supabase/migrations/0001_classe.sql`](supabase/migrations/0001_classe.sql).

![Caricamento di una registrazione, selezione di un intervallo, scelta del termine Biophony, nota e salvataggio del progetto](docs/screenshots/annotate.gif)

## Che cosa fa

- **Annotazione a orecchio.** Si seleziona un intervallo sulla forma d'onda, gli si assegna uno dei 128 termini di otto tassonomie e si aggiunge una nota. Ogni annotazione resta sulla forma d'onda come riquadro colorato.
- **Forma e strati.** Sezioni di struttura con etichette libere, strati sincronici in cui ordinare le annotazioni, relazioni form-building fra gli elementi. Le relazioni fra elementi con una posizione nel tempo compaiono come archi. Strati e relazioni si ispirano all'Aural Sonology.
- **Notazione.** Quindici segni spettromorfologici originali, da collocare su una corsia sotto la forma d'onda.
- **In locale e senza rete.** Audio e progetti restano nel browser, tranne ciò che si condivide in una classe. L'app si installa e funziona offline, con l'interfaccia in italiano e in inglese.
- **Formati aperti.** JSON che si può importare di nuovo, PDF pronto per la stampa e manifest IIIF Presentation 3.0 collegato a un vocabolario SKOS.

## Schermate

| | |
|---|---|
| ![Sei annotazioni sulla forma d'onda e nell'elenco, con i segni di notazione e gli archi delle relazioni](docs/screenshots/waveform.png)<br>Le annotazioni, con notazione e relazioni sulla stessa linea del tempo | ![Le otto tassonomie e i primi termini della spettromorfologia di Smalley](docs/screenshots/vocabulary.png)<br>Il vocabolario, con una selezione pronta per il termine |
| ![Tre sezioni in elenco e una quarta in preparazione](docs/screenshots/structure.png)<br>Le sezioni di struttura, coi tempi presi dalla selezione | ![La finestra che esporta un manifest IIIF](docs/screenshots/export-iiif.png)<br>L'esportazione IIIF |

La registrazione nelle immagini è un paesaggio portuale sintetico, creato per questa pagina.

## Provala

L'app è gratuita e si usa nel browser all'indirizzo **https://atelier.francescomariano.art/**.

1. **Carica** un file audio in WAV, MP3, FLAC, OGG, M4A, AAC o AIFF. Lo decodifica il browser, e WAV e MP3 sono le scelte più sicure. Alcuni file `.m4a` dei Memo Vocali dell'iPhone usano il codec HE-AAC, e se la decodifica fallisce un avviso invita a convertirli in WAV o MP3.
2. **Annota.** Trascina sulla forma d'onda per selezionare un intervallo e scegli un termine. Il riquadro che compare si sposta dall'etichetta e si ridimensiona dai bordi, e un clic sull'etichetta lo fa ascoltare fino alla fine. Sugli schermi a tocco i bordi compaiono toccando l'etichetta. Le note stanno nella scheda *Annotazioni*, le sezioni nella scheda *Struttura*, strati, segni e relazioni nei pannelli sotto la forma d'onda. Il pulsante *Spettrogramma* aggiunge uno spettrogramma a scala mel fino a 4 kHz.
3. **Esporta** in JSON per continuare a lavorare, in PDF per stampare o consegnare, in IIIF per pubblicare.

L'app salva il progetto nel browser circa un secondo dopo ogni modifica e riapre l'ultimo quando torni con lo stesso browser. Prima di chiudere la pagina o di iniziare un altro progetto conferma la nota che stai scrivendo, poi premi *Salva* nell'intestazione e aspetta la conferma verde.

Per avere un backup, conserva il JSON esportato insieme al file audio originale. Per riprendere da lì scegli *Importa JSON* e apri il progetto, poi scegli *Seleziona audio* e carica la registrazione. L'importazione di un progetto già presente nel browser sostituisce la copia salvata, quindi esporta prima quella se ti serve.

**Limite noto della versione 2.1.4.** Lo spettrogramma lascia vuota la banda sopra i 4 kHz.

## Vocabolario controllato

128 termini in otto tassonomie, ognuno con etichetta e definizione in italiano e in inglese.

| Tassonomia | Termini | Che cosa descrive | Riferimento |
|---|---|---|---|
| Schaeffer, tipo-morfologia | 34 | Massa, grain, allure, criterio di mantenimento, calibre, profilo dinamico | *Traité des objets musicaux*, 1966 |
| Smalley, spettromorfologia | 51 | Spectral typology, spectral space, occupancy, motion, growth, behaviour, onset, continuant, termination, surrogacy, gesture e texture | *Spectromorphology*, 1997 |
| Schafer, paesaggio sonoro | 13 | Keynote, signal, soundmark e suoni archetipici, Hi-Fi e Lo-Fi, sette bande spettrali | *The Tuning of the World*, 1977 |
| Krause, ipotesi della nicchia acustica | 7 | Biofonia, antropofonia, geofonia, nicchia spettrale e temporale, frequency partitioning, competizione acustica | *The Great Animal Orchestra*, 2012 |
| Chion, modi di ascolto | 3 | Ascolto causale, semantico e ridotto | *Audio-Vision*, 1994 |
| Truax, comunicazione acustica | 6 | Tre modi di ascolto e tre livelli di comunicazione | *Acoustic Communication*, 1984 e 2001 |
| Westerkamp, soundwalking | 4 | Soundwalk, indexical listening, inductive listening, soundscape composition | *Soundwalking*, 2007 |
| Wishart, sonic art | 10 | Topologie, continuità, aggregazioni | *On Sonic Art*, 1985 e 1996, *Audible Design*, 1994 |

La notazione aggiunge 15 segni in sei categorie (tipologia e mantenimento, massa, profilo dinamico, profilo di massa, grana e allure, moto). Sono forme geometriche disegnate per questo progetto, distinte dai segni di Thoresen e Hedman e dal font Sonova. Nell'app hanno il nome in italiano, e il vocabolario pubblicato ne dà nome e definizione nelle due lingue.

## Esportazione IIIF

*Esporta IIIF* trasforma un progetto in un manifest della [IIIF Presentation API 3.0](https://iiif.io/api/presentation/3.0/). L'esportazione è la funzione pura `buildIiifManifest` in [`src/lib/iiifExporter.ts`](src/lib/iiifExporter.ts), con i suoi test.

| Nell'Atelier | Nel manifest |
|---|---|
| Registrazione | `Canvas` con la sola `duration`, dipinto da una risorsa `Sound` all'URL pubblico indicato nella finestra di esportazione |
| Annotazione | Web Annotation con motivazione `tagging`, più `commenting` quando c'è la nota. Un `TextualBody` porta termine, tassonomia e gruppo nella lingua di annotazione, una `SpecificResource` con `purpose: classifying` porta l'URI SKOS del termine, e il target ha il frammento temporale `#t=inizio,fine` |
| Strato | Una `AnnotationPage` per ogni strato che contiene annotazioni, più una pagina comune per le annotazioni senza strato |
| Sezione di struttura | `Range` in `structures`, con il frammento `t=` sull'id del canvas come nelle ricette 0026 e 0064 del Cookbook |
| Segno di notazione | Web Annotation con motivazione `describing` e l'URI SKOS del segno, in una pagina a parte |

Le etichette dei metadati sono bilingui, il genere conserva la lingua del progetto e `seeAlso` punta all'indice del vocabolario SKOS. I nomi di autore e annotatore e le relazioni fra gli elementi restano nel JSON dell'Atelier.

L'esportazione applica quattro regole.

- I tempi si riportano dentro la durata della registrazione e si arrotondano al millesimo di secondo. Un intervallo di durata zero, o con la fine prima dell'inizio, diventa `#t=inizio`.
- Negli URI si codificano i soli caratteri vietati e restano intatti quelli non ASCII, così l'URI del termine coincide con l'`@id` del vocabolario (`schaeffer.massa.cannelée`).
- Un termine uscito dal vocabolario conserva l'etichetta e resta senza URI.
- Il progetto deve avere una durata audio valida, e gli URI di base sono assoluti `http(s)` senza frammento `#`.

Un manifest si pubblica in tre passi.

1. Nella finestra di esportazione sostituisci i due indirizzi già scritti, cioè l'URI base del manifest, per esempio `https://example.org/iiif/porto` (l'`id` sarà `<base>/manifest.json`, quello del canvas `<base>/canvas/1`), e l'URL pubblico dell'audio. La base del vocabolario resta quella dell'Atelier, a meno di ospitarne una copia altrove.
2. Pubblica il file esportato come `manifest.json` sotto quella base, e la registrazione al suo URL nello stesso formato che hai annotato. Servili su HTTPS con l'intestazione `Access-Control-Allow-Origin: *`.
3. Controlla il manifest con il [validatore IIIF](https://presentation-validator.iiif.io/), versione 3.0, e aprilo in un viewer che supporta l'audio, per esempio [Theseus](https://theseusviewer.org/).

Per leggere il manifest da codice, le annotazioni stanno in `items[0].annotations[*].items`, ognuna con `target` e con `body` come array di corpi distinti da `purpose`. Le sezioni stanno in `structures[0].items`. `annotations` compare quando il progetto ha annotazioni o segni, `structures` quando ha sezioni. `seeAlso[0]` è l'indice del vocabolario.

Una demo è in linea. Puoi leggerne il [manifest](https://atelier.francescomariano.art/iiif/demo/manifest.json), scaricare il [progetto dell'Atelier](https://atelier.francescomariano.art/iiif/demo/project.annotation.json) da cui nasce oppure [aprirla in Theseus](https://theseusviewer.org/?iiif-content=https://atelier.francescomariano.art/iiif/demo/manifest.json). Usa una registrazione della raccolta di esempi IIIF, e il suo manifest passa il validatore senza errori né avvisi.

## Vocabolario SKOS

Tassonomie, gruppi, termini e segni di notazione sono pubblicati come [SKOS](https://www.w3.org/TR/skos-reference/) in JSON-LD, serviti con CORS.

- [`index.json`](https://atelier.francescomariano.art/vocab/index.json) elenca i nove schemi, i 128 termini e i 15 segni. Da ogni termine o segno si risale al gruppo con `broader`, dagli schemi si scende ai gruppi con `hasTopConcept`.
- Ogni tassonomia è un `skos:ConceptScheme` (`/vocab/schaeffer`, `/vocab/smalley` e così via), con `hasTopConcept` verso i gruppi, fonte e citazione bibliografica.
- Ogni gruppo (`/vocab/schaeffer.massa`) e ogni termine (`/vocab/schaeffer.massa.tonica`) è un `skos:Concept`, con `prefLabel` in italiano e inglese, `inScheme` e, per i termini, `definition` e `broader`. L'URI di un termine è la base più il suo `termId`, lo stesso identificatore che compare nel JSON dell'Atelier.
- Lo schema `notation` (`/vocab/notation`) pubblica i 15 segni, un concetto per segno (`/vocab/notation.tipologia.impulso`), in sei categorie.

```sh
curl https://atelier.francescomariano.art/vocab/schaeffer.massa.tonica
```

I file nascono da `npm run vocab` (`scripts/build_vocab.py`) a partire da `src/data/taxonomies.json` e `src/data/notationSigns.json`. `python3 scripts/build_vocab.py --check` confronta ogni file pubblicato con le sorgenti, e un test dentro `npm run test` controlla l'indice.

## Formato JSON

Un progetto ha questa forma, con segnaposto come `uuid-progetto` al posto degli identificatori unici.

```jsonc
{
  "schemaVersion": "1.0",
  "id": "uuid-progetto",
  "audio": { "filename": "porto-alba.wav", "durationSeconds": 48, "sampleRate": 48000, "channels": 1 },
  "metadata": { "title": "Porto all'alba", "language": "it", "startedAt": "2026-12-20T13:00:00Z" },
  "annotations": [
    {
      "id": "uuid-annotazione",
      "startSec": 6.1,
      "endSec": 13.6,
      "taxonomy": "krause",
      "termId": "krause.biophony",
      "termLabel": "Biofonia",
      "note": "Richiami di gabbiani in tre gruppi brevi.",
      "color": "#22d3ee",
      "createdAt": "2026-12-20T13:00:00Z",
      "updatedAt": "2026-12-20T13:00:00Z",
      "layerId": "uuid-strato"
    }
  ],
  "structure": [
    {
      "id": "uuid-sezione",
      "startSec": 0,
      "endSec": 15.5,
      "label": "Apertura",
      "note": "Risacca e gabbiani, prima di ogni suono umano."
    }
  ],
  "layers": [{ "id": "uuid-strato", "name": "Primo piano", "order": 0 }],
  "notation": [
    {
      "id": "uuid-segno",
      "startSec": 6.6,
      "endSec": 13.4,
      "signId": "tipologia.iterato",
      "anchor": "time",
      "createdAt": "2026-12-20T13:00:00Z",
      "updatedAt": "2026-12-20T13:00:00Z"
    }
  ],
  "relations": []
}
```

`sampleRate` è la frequenza a cui il browser ha decodificato l'audio e può differire da quella del file. `layers`, `notation` e `relations` sono opzionali, come `layerId` nelle annotazioni, e lo schema completo sta in [`src/types/annotation.ts`](src/types/annotation.ts). L'importazione accetta ogni versione 1.x e conserva i blocchi scritti da altri strumenti, come `recording` e `analysis`.

## Toolkit collegato

Il JSON esportato alimenta [soundscape-audio-analysis](https://github.com/francmo/soundscape-audio-analysis), un toolkit Python open source, distribuito come skill di Claude Code, che analizza la stessa registrazione e usa lo stesso vocabolario.

- `soundscape enrich` aggiunge al JSON i risultati dell'analisi. Importando il file arricchito si esaminano gli strati e le relazioni che suggerisce. L'Atelier ne ricava anche una bozza di notazione, con i segni da confermare uno alla volta o tutti insieme.
- `soundscape compare` misura quanto orecchio e macchina concordano su confini strutturali, famiglie di sorgenti sonore e copertura delle annotazioni.

Il metodo che unisce i due strumenti è descritto nel working paper [Soundscape Annotation](https://doi.org/10.5281/zenodo.20282495), in italiano con edizione inglese.

Il toolkit conserva la copia di riferimento del vocabolario, in `~/.claude/skills/soundscape-audio-analysis/references/taxonomies.json`. Uno script la copia nell'app e sostituisce per intero `src/data/taxonomies.json`. L'anteprima mostra la direzione della copia e il numero di termini dei due file, che conviene confrontare prima di procedere.

```sh
python3 scripts/sync_taxonomies.py --dry-run
```

Poi si copia e si rigenera il vocabolario SKOS.

```sh
python3 scripts/sync_taxonomies.py
npm run vocab
```

Con `--export-to-skill` la copia va nella direzione opposta e sostituisce per intero il file del toolkit. Serve quando una modifica nasce nell'app, e anche qui si comincia dall'anteprima con `--export-to-skill --dry-run`.

Quando un termine esce dal vocabolario, le annotazioni che lo usano restano valide e compaiono con il segno *Termine non più nel vocabolario*, e un avviso ne riporta il numero. La riconciliazione resta una scelta di chi annota.

## Avvio in locale

Si consiglia Node.js 24 o successivo, e l'integrazione continua gira su Node.js 26. Gli script del vocabolario chiedono Python 3.

```sh
git clone https://github.com/francmo/soundscape-annotation-atelier.git
cd soundscape-annotation-atelier
npm ci
npm run dev
```

| Comando | Che cosa fa |
|---|---|
| `npm run lint` | Esegue ESLint |
| `npm run test` | Prova importazione, formati dei tempi, bozze di notazione, esportazione IIIF e indice del vocabolario |
| `npm run build` | Controlla i tipi e costruisce l'app in `dist/` |
| `npm run preview` | Serve l'app costruita |
| `npm run vocab` | Rigenera i file SKOS in `public/vocab/` |
| `python3 scripts/build_vocab.py --check` | Confronta ogni file SKOS con le sorgenti |
| `npm run demo:iiif` | Rigenera il manifest della demo in `public/iiif/demo/` |

In sviluppo le corsie della notazione e delle fasi mostrano contenuti di prova finché il progetto non ha i suoi. Per vedere l'app com'è pubblicata si lancia `npm run build` e poi `npm run preview`.

Per provare la classe si clona con `--branch classe-supabase`, si applica [`supabase/migrations/0001_classe.sql`](supabase/migrations/0001_classe.sql) a un progetto Supabase con gli accessi anonimi attivi e si scrivono `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.

Il deploy parte da solo su Vercel a ogni push su `main`. `vercel.json` aggiunge CORS e cache alle risorse `/iiif/` e `/vocab/` e il rewrite `/vocab/:id` verso `/vocab/:id.json`.

Costruita con React 19, TypeScript, Vite 8, Tailwind CSS 4, wavesurfer.js 7, i18next, idb, jsPDF e vite-plugin-pwa. La classe usa supabase-js.

## Come citare

Cita il software e il working paper. GitHub offre la citazione del software anche sotto *Cite this repository*.

```bibtex
@software{mariano2026atelier,
  author  = {Mariano, Francesco},
  title   = {{Soundscape Annotation Atelier}},
  year    = {2026},
  version = {2.1.4},
  url     = {https://github.com/francmo/soundscape-annotation-atelier},
  note    = {Web app, https://atelier.francescomariano.art/}
}

@techreport{mariano2026soundscape,
  author      = {Mariano, Francesco},
  title       = {{Soundscape Annotation: workflow iterativo,
                  stratificazione interpretativa e calibrazione di
                  una skill di analisi audio in didattica AFAM}},
  institution = {Accademia di Belle Arti di Macerata},
  year        = {2026},
  month       = {11},
  type        = {Working Paper},
  number      = {v1.1},
  doi         = {10.5281/zenodo.20282495},
  url         = {https://doi.org/10.5281/zenodo.20282495},
  note        = {In italiano, con edizione inglese}
}
```

Il DOI del working paper porta sempre all'ultima versione.

## Licenze

- Codice sotto [Apache License 2.0](LICENSE).
- Vocabolario controllato, segni di notazione, progetto e manifest della demo IIIF e documentazione sotto [CC BY 4.0](LICENSE-CC-BY-4.0). La registrazione collegata dalla demo ha diritti separati.
- Software e font di terzi sotto le rispettive licenze. [`NOTICE`](NOTICE) nomina i principali.

Di [Francesco Mariano](https://www.francescomariano.art/), compositore e artista sonoro.
