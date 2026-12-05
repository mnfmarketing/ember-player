// Ember's extra book formats, on top of what foliate-js reads (EPUB, MOBI, AZW3, FB2, CBZ, PDF):
// plain text, Markdown, web pages (HTML) and Word documents (DOCX). Each becomes a book of chapters,
// split at its headings, so the reader's pages, contents, highlights and search work the same.

import { makeBook as makeFoliateBook } from './foliate/view.js'

const XHTML = 'application/xhtml+xml'
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const extOf = name => {
    const n = (name || '').toLowerCase()
    if (n.endsWith('.fb2.zip')) return 'fbz'
    const i = n.lastIndexOf('.')
    return i >= 0 ? n.slice(i + 1) : ''
}

export const TEXT_FORMATS = ['txt', 'text', 'md', 'markdown', 'html', 'htm', 'xhtml', 'docx']
export const ALL_FORMATS = ['epub', 'kepub', 'mobi', 'azw', 'azw3', 'prc', 'fb2', 'fbz', 'cbz', 'pdf', ...TEXT_FORMATS]

const template = (title, body, lang) => `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"${lang ? ` lang="${lang}" xml:lang="${lang}"` : ''}>
<head><meta charset="utf-8"/><title>${esc(title)}</title>
<style>
body { margin: 0; }
h1, h2, h3 { line-height: 1.25; }
h1 { font-size: 1.6em; margin: 1.2em 0 0.8em; }
h2 { font-size: 1.3em; margin: 1.1em 0 0.6em; }
p { margin: 0 0 0.8em; }
pre, code { white-space: pre-wrap; font-family: ui-monospace, Menlo, monospace; font-size: 0.9em; }
img { max-width: 100%; height: auto; }
blockquote { margin: 0 0 0.8em 1.2em; font-style: italic; }
table { border-collapse: collapse; }
td, th { border: 1px solid rgba(128,128,128,.4); padding: .2em .4em; }
</style></head><body>${body}</body></html>`

/** Turns an HTML string into well-formed XHTML (the reader's pages and highlights need it). */
const toXHTML = html => {
    const doc = new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html')
    for (const el of doc.querySelectorAll('script, iframe, object, embed, form, input, button')) el.remove()
    for (const el of doc.querySelectorAll('*')) {
        for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name)
    }
    return new XMLSerializer().serializeToString(doc.body).replace(/^<body[^>]*>|<\/body>$/g, '')
}

/** Splits a document at its h1/h2 headings into chapters, and long stretches into parts. */
const splitHTML = (html, fallbackTitle) => {
    const doc = new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html')
    const nodes = [...doc.body.childNodes]
    const levels = ['H1', 'H2'].filter(tag => doc.body.querySelector(`:scope > ${tag.toLowerCase()}`))
    const level = levels.find(tag => doc.body.querySelectorAll(`:scope > ${tag.toLowerCase()}`).length >= 2) ?? levels[0]
    const parts = []
    let cur = { title: '', nodes: [] }
    const push = () => { if (cur.nodes.some(n => n.textContent.trim() || n.nodeName === 'IMG' || n.querySelector?.('img'))) parts.push(cur) }
    for (const n of nodes) {
        if (level && n.nodeName === level) {
            push()
            cur = { title: n.textContent.trim(), nodes: [n] }
        } else cur.nodes.push(n)
    }
    push()
    // No headings (or very long chapters): parts of about 40,000 characters, at paragraph breaks.
    const out = []
    for (const p of parts.length ? parts : [{ title: fallbackTitle, nodes }]) {
        let chunk = [], size = 0, n = 0
        const flush = () => {
            if (!chunk.length) return
            n++
            out.push({ title: p.title ? (n > 1 ? `${p.title} (${n})` : p.title) : `Part ${out.length + 1}`, html: chunk.map(x => x.outerHTML ?? esc(x.textContent)).join('') })
            chunk = []; size = 0
        }
        for (const x of p.nodes) {
            chunk.push(x)
            size += (x.textContent || '').length
            if (size > 40000) flush()
        }
        flush()
    }
    return out
}

/** Plain text: paragraphs at blank lines; "Chapter 1", "PROLOGUE" and the like become headings. */
const textToHTML = text => {
    const t = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '')
    const blocks = t.split(/\n\s*\n/)
    // A book with one line per paragraph (no blank lines): each line is a paragraph.
    const lines = blocks.length < 3 && t.split('\n').length > 20 ? t.split('\n') : blocks
    const heading = /^\s*((chapter|part|book|prologue|epilogue|interlude|afterword|foreword|introduction|preface)\b[^\n]{0,80}|[IVXLC]{1,7}\.?|\d{1,3}\.?)\s*$/i
    return lines.map(b => b.trim()).filter(Boolean).map(b => {
        const oneLine = !b.includes('\n')
        if (oneLine && (heading.test(b) || (b.length < 60 && b === b.toUpperCase() && /[A-Z]/.test(b)))) return `<h2>${esc(b)}</h2>`
        return `<p>${esc(b).replace(/\n/g, '<br/>')}</p>`
    }).join('\n')
}

const decodeText = async file => {
    const buf = new Uint8Array(await file.arrayBuffer())
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('windows-1252').decode(buf) }
}

const htmlOfFile = async (file, ext) => {
    if (ext === 'docx') {
        if (!globalThis.mammoth) await import('./lib/mammoth.browser.min.js')
        const r = await globalThis.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })
        return { html: r.value, title: '' }
    }
    const text = await decodeText(file)
    if (ext === 'md' || ext === 'markdown') {
        const { marked } = await import('./lib/marked.esm.js')
        return { html: marked.parse(text, { async: false }), title: '' }
    }
    if (ext === 'html' || ext === 'htm' || ext === 'xhtml') {
        const doc = new DOMParser().parseFromString(text, 'text/html')
        return { html: doc.body?.innerHTML ?? '', title: doc.title?.trim() ?? '', lang: doc.documentElement.lang }
    }
    return { html: textToHTML(text), title: '' }
}

export const makeTextBook = async (file, name) => {
    const ext = extOf(name || file.name)
    const base = (name || file.name || 'Book').replace(/\.[^.]+$/, '')
    const { html, title, lang } = await htmlOfFile(file, ext)
    const chapters = splitHTML(toXHTML(html), title || base)
    const urls = []
    const book = {
        metadata: { title: title || base, author: [], language: lang || 'en' },
        getCover: () => null,
        dir: 'auto',
    }
    book.sections = chapters.map((c, index) => {
        const str = template(c.title, c.html, lang)
        const blob = new Blob([str], { type: XHTML })
        let url = null
        return {
            id: index,
            load: () => (url ??= (urls.push(URL.createObjectURL(blob)), urls[urls.length - 1])),
            createDocument: () => new DOMParser().parseFromString(str, XHTML),
            size: blob.size,
        }
    })
    book.toc = chapters.length > 1 ? chapters.map((c, index) => ({ label: c.title, href: String(index) })) : []
    book.resolveHref = href => {
        const [a, b] = String(href).split('#')
        return { index: Number(a) || 0, anchor: b ? doc => doc.getElementById(b) : undefined }
    }
    book.splitTOCHref = href => [Number(String(href).split('#')[0]), null]
    book.getTOCFragment = doc => doc.documentElement
    book.isExternal = uri => /^\w+:/i.test(uri)
    book.destroy = () => urls.forEach(u => URL.revokeObjectURL(u))
    return book
}

/** Any book Ember can read, by its contents (and its name for the text formats). */
export const makeAnyBook = async (file, name) => {
    const ext = extOf(name || file.name)
    if (TEXT_FORMATS.includes(ext)) return makeTextBook(file, name)
    // foliate decides by the file's insides; give it the name too (CBZ and FB2 need it).
    const named = new File([file], name || file.name || `book.${ext}`, { type: file.type })
    const book = await makeFoliateBook(named)
    // Comics: pages are numbered, not named after their image files.
    if (ext === 'cbz' && Array.isArray(book.toc)) book.toc = book.toc.map((t, i) => ({ ...t, label: `Page ${i + 1}` }))
    if (ext === 'cbz' && book.metadata) book.metadata.title = (name || file.name || '').replace(/\.cbz$/i, '')
    return book
}

// What a book says about itself (for adding it to the library before it's ever opened).
const langOf = x => !x ? '' : typeof x === 'string' ? x : (x[Object.keys(x)[0]] ?? '')
const peopleOf = x => {
    const one = p => (typeof p === 'string' ? p : langOf(p?.name))
    if (!x) return ''
    return (Array.isArray(x) ? x.map(one) : [one(x)]).filter(Boolean).join(', ')
}
const textOf = s => !s ? '' : new DOMParser().parseFromString(s, 'text/html').body.textContent?.trim() ?? ''

/** { title, author, description, series, seriesIndex, cover (Blob or null), fixedLayout } */
export const bookInfo = async (file, name) => {
    const book = await makeAnyBook(file, name)
    const m = book.metadata ?? {}
    let cover = null
    try { cover = (await book.getCover?.()) ?? null } catch { /* no cover */ }
    const series = m.belongsTo?.series
    const s = Array.isArray(series) ? series[0] : series
    const index = s?.position != null ? parseFloat(s.position) : NaN
    return {
        title: langOf(m.title), author: peopleOf(m.author), description: textOf(langOf(m.description)),
        series: s ? langOf(s.name) : '', seriesIndex: isNaN(index) ? null : index, cover,
        fixedLayout: book.rendition?.layout === 'pre-paginated',
    }
}
