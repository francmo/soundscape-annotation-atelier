# Soundscape Annotation Atelier

A web app for annotating soundscapes, field recordings and electroacoustic music by ear, with a controlled vocabulary, an original notation and exports to JSON, PDF and IIIF.

**[Open the app](https://atelier.francescomariano.art/)** | [Changelog](CHANGELOG.md) | [Versione italiana](README.it.md)

**On this branch, a shared listening class.** A teacher opens a class on a recording and shares its six-character code. Students join with a nickname and the same audio file, and each participant sees the others' annotations arrive live on the waveform. The published app is built from `main`, so the class lives only here.

**Where the data goes.** The audio stays on each device. Supabase stores the title and code of the class, the fingerprint of the audio file, anonymous user IDs, nicknames, annotations with their notes, and timestamps. Row level security lets only the participants of a class read them. Joining also shares the annotations already in the open project. Closing a class deletes its annotations at once, and the class with its nicknames within two days. A class left open, and anonymous IDs no longer in use, are deleted after 30 days. The schema and its policies are in [`supabase/migrations/0001_classe.sql`](supabase/migrations/0001_classe.sql).

![Loading a recording, selecting a range, choosing the term Biophony, adding a note and saving the project](docs/screenshots/annotate.gif)

## What it does

- **Annotation by ear.** Select a time range on the waveform, tag it with one of 128 terms from eight taxonomies, add a note. Each annotation stays on the waveform as a coloured region.
- **Form and layers.** Give structural sections your own labels, organise annotations into synchronic layers, and link elements with form-building relations. Relations between timed elements appear as arcs on the timeline.
- **Notation.** Place 15 original spectromorphological signs on a lane under the waveform.
- **Local and offline.** Audio and projects stay in the browser, apart from what you share in a class. The app can be installed and works offline, with an interface in English and Italian.
- **Open formats.** JSON that can be imported again, a print-ready PDF, and a IIIF Presentation 3.0 manifest linked to a SKOS vocabulary.

## Screenshots

| | |
|---|---|
| ![Six annotations drawn on the waveform and listed beside it, with notation signs and relation arcs below](docs/screenshots/waveform.png)<br>Annotations, with notation signs and relations on the same timeline | ![The eight taxonomies and the first terms of Smalley's spectromorphology](docs/screenshots/vocabulary.png)<br>The vocabulary, with a selection ready to be tagged |
| ![Three sections in the list and a fourth being added](docs/screenshots/structure.png)<br>Structural sections, with times taken from the selection | ![The window that exports a IIIF manifest](docs/screenshots/export-iiif.png)<br>The IIIF export |

The recording in the images is a synthetic harbour soundscape made for this page.

## Try it

The app is free and runs in the browser at **https://atelier.francescomariano.art/**.

1. **Load** an audio file, in WAV, MP3, FLAC, OGG, M4A, AAC or AIFF. Your browser decodes it, and WAV and MP3 are the safest choices.
2. **Annotate.** Drag on the waveform to select a range, then choose a term. The region that appears moves by its label and resizes by its edges, and a click on the label plays it up to its end. On touch screens, tap the label to show the edges. Notes go in the *Annotations* tab, sections in the *Structure* tab, layers, signs and relations in the panels below the waveform. The *Spectrogram* button adds a mel spectrogram up to 4 kHz.
3. **Export** to JSON to keep working, to PDF to print or hand in, to IIIF to publish.

The app saves the project in the browser about a second after each change, and reopens the last one when you come back with the same browser. Before closing the page or starting a new project, confirm any note you are editing, then press *Save* in the header and wait for the green confirmation.

For a backup, keep the exported JSON together with the original audio file. To resume from them, choose *Import JSON* and open the project, then choose *Select audio* and load the recording. Importing a project that is already in the browser replaces the saved copy, so export that one first if you need it.

**Known limit of version 2.1.4.** The spectrogram leaves the band above 4 kHz blank.

## Controlled vocabulary

128 terms in eight taxonomies, each with a label and a definition in English and Italian.

| Taxonomy | Terms | What it describes | Reference |
|---|---|---|---|
| Schaeffer, typo-morphology | 34 | Mass, grain, allure, maintenance criterion, calibre, dynamic profile | *Traité des objets musicaux*, 1966 |
| Smalley, spectromorphology | 51 | Spectral typology, space and occupancy, motion, growth, behaviour, onset, continuant, termination, surrogacy, gesture and texture | *Spectromorphology*, 1997 |
| Schafer, soundscape | 13 | Keynote, signal, soundmark and archetypal sounds, Hi-Fi and Lo-Fi, seven spectral bands | *The Tuning of the World*, 1977 |
| Krause, acoustic niche hypothesis | 7 | Biophony, anthrophony, geophony, spectral and temporal niches, frequency partitioning, acoustic competition | *The Great Animal Orchestra*, 2012 |
| Chion, listening modes | 3 | Causal, semantic and reduced listening | *Audio-Vision*, 1994 |
| Truax, acoustic communication | 6 | Three listening modes and three levels of communication | *Acoustic Communication*, 1984 and 2001 |
| Westerkamp, soundwalking | 4 | Soundwalk, indexical and inductive listening, soundscape composition | *Soundwalking*, 2007 |
| Wishart, sonic art | 10 | Sonic topologies, continuity, aggregations | *On Sonic Art*, 1985 and 1996, *Audible Design*, 1994 |

The notation adds 15 signs in six categories (typology and sustainment, mass, dynamic profile, mass profile, grain and allure, motion). They are geometric shapes drawn for this project, distinct from the signs of Thoresen and Hedman and from the Sonova font. The app names them in Italian, and the published vocabulary has their names and definitions in both languages.

## IIIF export

*Export IIIF* turns a project into a manifest of the [IIIF Presentation API 3.0](https://iiif.io/api/presentation/3.0/).

| In the Atelier | In the manifest |
|---|---|
| Recording | `Canvas` with a `duration`, painted by a `Sound` at the public URL you enter |
| Annotation | Web Annotation with motivation `tagging`, plus `commenting` when there is a note, with the SKOS URI of the term and a time fragment `#t=start,end` |
| Layer | `AnnotationPage` of its own, when the layer contains annotations. Annotations without a layer share a default page |
| Structural section | `Range` in `structures` |
| Notation sign | Web Annotation with motivation `describing` and the SKOS URI of the sign, on a separate page |

Times are clipped to the duration of the recording and rounded to the millisecond. A term that has left the vocabulary keeps its label without a URI. The names of author and annotator, and the relations between elements, stay in the JSON export.

Publishing a manifest takes three steps.

1. In the export window replace the two prefilled addresses, which are the base URI of the manifest, for example `https://example.org/iiif/harbour`, and the public URL of the audio.
2. Publish the exported file as `manifest.json` under that base, and the recording at its URL in the same format you annotated. Serve both over HTTPS with the header `Access-Control-Allow-Origin: *`.
3. Check the manifest with the [IIIF validator](https://presentation-validator.iiif.io/), version 3.0, and open it in a viewer with audio support, such as [Theseus](https://theseusviewer.org/).

A demo is online. You can read its [manifest](https://atelier.francescomariano.art/iiif/demo/manifest.json), download the [Atelier project](https://atelier.francescomariano.art/iiif/demo/project.annotation.json) behind it or [open it in Theseus](https://theseusviewer.org/?iiif-content=https://atelier.francescomariano.art/iiif/demo/manifest.json).

## SKOS vocabulary

Taxonomies, groups, terms and notation signs are published as [SKOS](https://www.w3.org/TR/skos-reference/) in JSON-LD, served with CORS headers. The URI of a term is `https://atelier.francescomariano.art/vocab/` followed by the `termId` found in the JSON export. [`index.json`](https://atelier.francescomariano.art/vocab/index.json) lists the nine schemes, the 128 terms and the 15 signs, and `broader` leads from each term or sign to its group.

```sh
curl https://atelier.francescomariano.art/vocab/krause.biophony
```

```jsonc
{
  "@context": { /* ... */ },
  "@id": "https://atelier.francescomariano.art/vocab/krause.biophony",
  "@type": "skos:Concept",
  "notation": "krause.biophony",
  "prefLabel": { "it": "Biofonia", "en": "Biophony" },
  "definition": {
    "it": "Suoni prodotti da organismi viventi non umani (animali, insetti).",
    "en": "Sounds produced by non-human living organisms (animals, insects)."
  },
  "broader": "https://atelier.francescomariano.art/vocab/krause.fonti",
  "inScheme": "https://atelier.francescomariano.art/vocab/krause"
}
```

## JSON format

A minimal project looks like this, with `uuid` in place of each unique identifier.

```jsonc
{
  "schemaVersion": "1.0",
  "id": "uuid",
  "audio": { "filename": "harbour-at-dawn.wav", "durationSeconds": 48, "sampleRate": 48000, "channels": 1 },
  "metadata": { "title": "Harbour at dawn", "language": "en", "startedAt": "2026-12-20T13:00:00Z" },
  "annotations": [
    {
      "id": "uuid",
      "startSec": 6.1,
      "endSec": 13.6,
      "taxonomy": "krause",
      "termId": "krause.biophony",
      "termLabel": "Biophony",
      "note": "Gull calls in three short groups.",
      "color": "#22d3ee",
      "createdAt": "2026-12-20T13:00:00Z",
      "updatedAt": "2026-12-20T13:00:00Z"
    }
  ],
  "structure": [{ "id": "uuid", "startSec": 0, "endSec": 15.5, "label": "Opening" }]
}
```

`sampleRate` is the rate at which the browser decoded the audio, and it can differ from that of the file. `layers`, `notation` and `relations` are optional, and the full schema is in [`src/types/annotation.ts`](src/types/annotation.ts). The importer accepts every 1.x version of the schema and keeps the top-level blocks added by other tools.

## Companion toolkit

The JSON export feeds [soundscape-audio-analysis](https://github.com/francmo/soundscape-audio-analysis), an open source Python toolkit packaged as a Claude Code skill, which analyses the same recording and uses the same vocabulary.

- `soundscape enrich` adds the results of the analysis to the JSON. Import the enriched file to review the layers and relations it suggests. The Atelier also derives a draft of the notation, whose signs you can confirm one at a time or all at once.
- `soundscape compare` measures how far ear and machine agree on structural boundaries, families of sound sources and coverage of the annotations.

The method behind the two tools is described in the working paper [Soundscape Annotation](https://doi.org/10.5281/zenodo.20282495), in Italian with an English edition.

The toolkit keeps the master copy of the vocabulary, in `~/.claude/skills/soundscape-audio-analysis/references/taxonomies.json`. `python3 scripts/sync_taxonomies.py --dry-run` shows the direction of the copy and the number of terms on each side. Without the option, the command replaces `src/data/taxonomies.json` as a whole, so compare the two files first. `npm run vocab` then rebuilds the SKOS files.

## Run it locally

Node.js 24 or later is recommended, and continuous integration runs on Node.js 26. The vocabulary scripts need Python 3.

```sh
git clone https://github.com/francmo/soundscape-annotation-atelier.git
cd soundscape-annotation-atelier
npm ci
npm run dev
```

| Command | What it does |
|---|---|
| `npm run lint` | Runs ESLint |
| `npm run test` | Tests import, time formats, notation drafts, IIIF export and the index of the vocabulary |
| `npm run build` | Checks the types and builds the app in `dist/` |
| `npm run preview` | Serves the built app |
| `npm run vocab` | Rebuilds the SKOS files in `public/vocab/` |
| `python3 scripts/build_vocab.py --check` | Compares every SKOS file with its sources |
| `npm run demo:iiif` | Rebuilds the demo manifest in `public/iiif/demo/` |

In development the notation and phase lanes show sample content until the project has its own. Run `npm run build` and then `npm run preview` to see the app as it is published.

To run the class, clone with `--branch classe-supabase`, apply [`supabase/migrations/0001_classe.sql`](supabase/migrations/0001_classe.sql) to a Supabase project with anonymous sign-ins enabled, and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.

Built with React 19, TypeScript, Vite 8, Tailwind CSS 4, wavesurfer.js 7, i18next, idb, jsPDF and vite-plugin-pwa. The class uses supabase-js.

## How to cite

Please cite the software and the working paper. GitHub also offers the citation of the software under *Cite this repository*.

```bibtex
@software{mariano2026atelier,
  author  = {Mariano, Francesco},
  title   = {{Soundscape Annotation Atelier}},
  year    = {2026},
  version = {2.1.4},
  url     = {https://github.com/francmo/soundscape-annotation-atelier},
  note    = {Web app at https://atelier.francescomariano.art/}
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
  note        = {In Italian, with an English edition}
}
```

The DOI of the working paper always leads to its latest version.

## Licenses

- Code under the [Apache License 2.0](LICENSE).
- Controlled vocabulary, notation signs, project and manifest of the IIIF demo, and documentation under [CC BY 4.0](LICENSE-CC-BY-4.0). The recording linked by the demo is subject to separate rights.
- Third-party software and fonts under their own licenses. [`NOTICE`](NOTICE) names the main ones.

Made by [Francesco Mariano](https://www.francescomariano.art/en/), composer and sound artist.
