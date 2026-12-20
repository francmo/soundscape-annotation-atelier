# Changelog

All notable changes to the Soundscape Annotation Atelier. Dates are those of the release commits.

## 2.1.4 - 2026-12-20

### Fixed

- A section or annotation that lay past the end of the recording gets its full region back as soon as its times are corrected. In 2.1.3 it stayed a thin line until the project was opened again.
- Labels crowded at the end of the waveform move back to the left, so each one stays within reach.

## 2.1.3 - 2026-12-20

### Fixed

- Every annotation and structural section is drawn on the waveform as a coloured region. Earlier versions kept only the last one on screen.
- The notation, relation and phase lanes follow the waveform when it scrolls. Earlier versions left them in place, and a sign added after scrolling got the wrong time.
- Selections keep working after a two-finger touch on the waveform. Earlier versions stopped accepting them until the audio was loaded again.
- A selection ends where the pointer is released. It used to end five pixels later.
- A region keeps its length when it is moved against the start or the end of the recording, and dragging one edge leaves the other exactly where it was.
- The form that edits a section follows its region when the region is moved or resized, and leaves untouched times exactly as they were. Opening another project closes it.

### Changed

- A selection can start over existing regions. Regions move by their label and resize by their edges, with annotations at the top and sections at the bottom.
- A click on a label plays the region up to its end and brings its edges to the front. On touch screens only those edges can be dragged, so a finger close to another region leaves it as it is.
- The waveform stays still while a pointer is pressed on it or on the lanes below, so a drag made during playback ends at the time under the pointer.
- Labels of nearby regions are arranged in rows. Where they overlap, the start of each one stays visible, and zooming in gives them more room.

## 2.1.2 - 2026-12-13

### Added

- Preview image and metadata for links shared on social networks.
- Links to the author's site and catalogue of web apps in the footer.

### Fixed

- The "Open project" and "Export IIIF" windows are centred on the screen, with the whole page dimmed behind them.
- The "Export IIIF" window scrolls on small screens.

### Documentation

- README and `CITATION.cff` cite version 1.1 of the working paper through its concept DOI, [10.5281/zenodo.20282495](https://doi.org/10.5281/zenodo.20282495).

## 2.1.1 - 2026-09-01

### Added

- The 15 notation signs are published as a SKOS scheme of their own, `notation`, in six categories.
- The SKOS index and every scheme declare the CC BY 4.0 license.
- `python3 scripts/build_vocab.py --check` compares every published SKOS file with its sources, and a test checks the index.
- The IIIF export window checks the URIs and the duration of the audio, and explains what to correct.
- `CITATION.cff`.

### Changed

- IIIF manifests have bilingual metadata labels and always link to the SKOS index in `seeAlso`.
- A term that has left the vocabulary keeps its label in the manifest and is exported without a URI.
- The README explains how to publish a manifest, how the SKOS vocabulary works and how to cite the software.

### Fixed

- Times in IIIF manifests are clipped to the duration of the recording and rounded to the millisecond. Ranges with no length, or with the end before the start, become `#t=start`.
- URIs of notation signs resolve to the published vocabulary.
- Identifiers with accented characters match the `@id` of the SKOS concept.

## 2.1.0 - 2026-09-01

### Added

- Export to IIIF Presentation API 3.0. The recording becomes a canvas with a duration, annotations become Web Annotations with time fragments, layers become annotation pages and sections become ranges ([#1](https://github.com/francmo/soundscape-annotation-atelier/issues/1)).
- The controlled vocabulary is published as SKOS in JSON-LD at `https://atelier.francescomariano.art/vocab/`, served with CORS headers.
- A [demo manifest](https://atelier.francescomariano.art/iiif/demo/manifest.json) with its Atelier project, kept up to date by a test.

## 2.0.6 - 2026-07-09

### Changed

- The Save button shows the state of the operation and turns green once the project is saved.

## 2.0.5 - 2026-07-09

### Added

- Projects are saved automatically shortly after every change, and the last project reopens with its audio after a page reload.

## 2.0.4 - 2026-07-09

### Changed

- The version badge in the header is larger and easier to read.

## 2.0.3 - 2026-07-09

### Fixed

- Selecting on the waveform by touch no longer triggers the browser's pull-to-refresh.

## 2.0.2 - 2026-07-02

### Added

- First test suite, on time formatting, JSON import and notation drafts.

### Changed

- The version shown in the app comes from `package.json`.
- Mobile browsers colour their address bar to match the app.

### Security

- Dependency updates fixed four vulnerabilities reported by `npm audit`.

## 2.0.1 - 2026-06-21

### Fixed

- Signs can be dragged from the palette on iPhone and iPad.

## 2.0.0 - 2026-06-21

Marks the arrival of notation and form-building relations, with the features listed under 1.8.0, 1.9.0 and 1.9.1.

## 1.9.1 - 2026-06-21

### Changed

- The notation lane has a light background and a prompt that explains how to add signs, and accepts signs dragged from the palette.

## 1.9.0 - 2026-06-21

### Added

- Repertoire of 15 original spectromorphological signs in six categories, in place of five provisional shapes.
- Draft of the notation, derived by the app from the toolkit's analysis, to confirm sign by sign or all at once.
- Signs can be placed with a click on the lane.
- Short in-app guide to notation.

## 1.8.0 - 2026-06-21

### Added

- Synchronic layers, with annotations assigned to each layer and the option to adopt the layers suggested by the toolkit.
- Notation lane under the waveform, with a palette, a glossary and signs that can be moved in time.
- Form-building relations between annotations, sections, layers and signs, listed in the PDF. Relations between timed elements are drawn as arcs on the timeline.
- Relations suggested by the toolkit can be reviewed and adopted.
- Lane with the phases of the energetic form identified by the toolkit.

### Fixed

- Audio loads on iPad from local network addresses without HTTPS.

## 1.7.0 - 2026-06-15

The numbering moves from 0.4.1 to 1.7.0 with this release.

### Added

- Start and end times of structural sections can be typed as mm:ss.
- Version badge in the header and footer.
- Import accepts every 1.x version of the annotation schema and keeps the `recording` and `analysis` blocks through import and export.
- The project stores the SHA-256 of the audio file when the browser can compute it.

### Changed

- Selections are green, and structural sections have higher contrast.
- The app looks for a new version every minute and whenever its tab comes back to the foreground, and switches to it by itself.

## 0.4.1 - 2026-05-09

### Fixed

- A clear message appears when the browser cannot decode a file, for example some `.m4a` voice memos.
- On iOS the file picker offers audio files.

## 0.4 - 2026-05-07

### Changed

- The vocabulary of the companion toolkit becomes the canonical source, imported with `scripts/sync_taxonomies.py`.

### Added

- Annotations whose term has left the vocabulary are marked in the list and counted in a notice.

## 0.3 - 2026-05-05

### Added

- List of saved projects, with reopening and deletion.
- JSON import, followed by the choice of the matching audio file.

## 0.2 - 2026-05-05

### Added

- Vocabulary extended from 51 to 128 terms, from five to eight taxonomies.
- Structure tab for sections with custom labels and interpretive notes.
- PDF export, mel spectrogram, installation as an app and offline use.
- `scripts/sync_taxonomies.py`, which exchanges the vocabulary with the companion toolkit.

## 0.1 - 2026-05-05

### Added

- Local audio loading, interactive waveform with time ranges, controlled vocabulary of 51 terms in five taxonomies, project metadata, saving in the browser, JSON export, Italian and English interface.
