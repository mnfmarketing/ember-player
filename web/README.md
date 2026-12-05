# Ember for the web

The same Ember as on the Fold and iPhone, in a browser: Google Drive books (streamed, and kept in the
browser as they play), folders on this computer (Chrome and Edge), files you drop in, podcasts, the
ebook reader (EPUB, Kindle MOBI/AZW3, FB2, CBZ comics, PDF, Word, Markdown, HTML and text), and sync
with the phones through Drive's hidden Ember folder.

The reader in `public/reader` is a copy of `reader/` on the `dev` branch (the one the phones use).

- `npm run dev`: run it locally. Add `?demo` to the address for the demo library.
- `npm test`: the sync rules (the same cases as Android and iOS).
- `ci/check.mjs`, `ci/shots.mjs`: browser checks and screenshots (the Web workflow runs both).

No keys or secrets live here. Google sign-in uses a public web client id, supplied at build time
(repository variable `EMBER_WEB_CLIENT_ID`) or pasted in Settings › Google Drive.
