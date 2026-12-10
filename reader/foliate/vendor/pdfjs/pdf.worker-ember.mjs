// Ember: the PDF worker, with newer JavaScript filled in first for older web engines. It also
// re-exports the worker, for when pdf.js has to run it on the page instead (no worker available).
import '../../../polyfills.js'
export * from './pdf.worker.mjs'
