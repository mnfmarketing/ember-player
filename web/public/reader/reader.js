// Ember's ebook reader: one reader for the Fold (Android WebView), iPhone and iPad (WKWebView) and the
// web version (an iframe). The host opens a book with emberReader.open({...}) and hears back where you
// are, your highlights and bookmarks, and your text settings. Pages are drawn by foliate-js (MIT).

import './foliate/view.js'
import { Overlayer } from './foliate/overlayer.js'
import { FootnoteHandler } from './foliate/footnotes.js'
import * as CFI from './foliate/epubcfi.js'
import { makeAnyBook } from './formats.js'

const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Talking to the app around the reader.
// Steps of opening a book, in the console (the Android app's log shows them; useful when a device's web engine misbehaves).
const trace = (...a) => { try { console.info('ember-reader:', ...a) } catch { /* no console */ } }
addEventListener('error', e => trace('error', e.message, e.filename, e.lineno))
addEventListener('unhandledrejection', e => trace('unhandled', String(e.reason?.stack ?? e.reason)))

const post = msg => {
    try {
        if (window.EmberHost?.postMessage) window.EmberHost.postMessage(JSON.stringify(msg))
        else if (window.webkit?.messageHandlers?.ember) window.webkit.messageHandlers.ember.postMessage(msg)
        else if (window.parent !== window) window.parent.postMessage({ emberReader: msg }, '*')
    } catch (e) { console.error(e) }
}

const COLORS = {
    yellow: '#f5d34a', green: '#7cd17c', blue: '#6fb4f0', pink: '#f08ab4', underline: '#e87a2e',
}
const COLOR_NAMES = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', underline: 'Underline' }

const FONTS = {
    publisher: { label: 'Book’s own', css: null },
    serif: { label: 'Serif', css: "Charter, 'Iowan Old Style', Georgia, 'Noto Serif', 'Droid Serif', serif" },
    sans: { label: 'Sans', css: "system-ui, -apple-system, Roboto, 'Segoe UI', 'Noto Sans', sans-serif" },
    wide: { label: 'Wide', css: "Verdana, Tahoma, 'DejaVu Sans', sans-serif" },
}

const THEMES = {
    light: { label: 'Light', bg: '#fbfaf7', fg: '#1d1c1a', link: '#b85a14' },
    sepia: { label: 'Sepia', bg: '#f4ecd8', fg: '#4b3a2a', link: '#9a5a1c' },
    dark: { label: 'Dark', bg: '#1b1b1d', fg: '#e3ded6', link: '#f0a868' },
    black: { label: 'Black', bg: '#000000', fg: '#cdc9c2', link: '#f0a868' },
}

const DEFAULT_PREFS = {
    theme: 'auto', font: 'publisher', size: 100, spacing: 1.5, margin: 1, justify: true, hyphenate: true,
    flow: 'paginated', spread: 'auto',
}

class Reader {
    prefs = { ...DEFAULT_PREFS }
    hostDark = matchMedia('(prefers-color-scheme: dark)').matches
    annotations = []
    view = null
    book = null
    loc = null
    accent = '#e87a2e'
    footnotes = new FootnoteHandler()

    constructor() {
        $('#close').onclick = () => post({ type: 'close' })
        $('#btn-toc').onclick = () => this.showContents()
        $('#btn-style').onclick = () => this.showStyle()
        $('#btn-search').onclick = () => this.showSearch()
        $('#btn-mark').onclick = () => this.toggleBookmark()
        $('#prev').onclick = () => this.view?.goLeft()
        $('#next').onclick = () => this.view?.goRight()
        $('#slider').addEventListener('input', e => this.view?.goToFraction(parseFloat(e.target.value)))
        $('#sheet-close').onclick = () => this.closeSheet()
        $('#sheet-scrim').onclick = () => this.closeSheet()
        document.addEventListener('keydown', e => this.onKey(e))
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => { this.hostDark = e.matches; this.applyPrefs() })
        window.addEventListener('message', e => {
            const m = e.data?.emberHost
            if (!m) return
            if (m.type === 'open') this.open(m.book)
            if (m.type === 'dark') this.setDark(m.dark)
            if (m.type === 'goTo') this.view?.goTo(m.target)
        })
        this.footnotes.addEventListener('before-render', e => {
            const { view } = e.detail
            view.addEventListener('link', ev => { ev.preventDefault(); this.hidePopup(); this.view.goTo(ev.detail.href) })
            view.renderer.setAttribute('flow', 'scrolled')
            view.renderer.setAttribute('margin', '0px')
            view.renderer.setAttribute('gap', '5%')
            view.renderer.setStyles?.(this.bookCSS())
        })
        this.footnotes.addEventListener('render', e => {
            const { view } = e.detail
            const box = document.createElement('div')
            box.className = 'footnote'
            box.style.height = '30vh'
            view.style.height = '100%'
            box.append(view)
            this.showPopupAt(this.lastTap ?? { x: innerWidth / 2, y: innerHeight / 2 }, box)
        })
    }

    // Opening

    /**
     * book: { url | blob, name, title, author, position: { cfi, fraction }, prefs, annotations, dark, accent }
     */
    async open(cfg) {
        try {
            if (cfg.prefs) this.prefs = { ...DEFAULT_PREFS, ...cfg.prefs }
            if (typeof cfg.dark === 'boolean') this.hostDark = cfg.dark
            if (cfg.accent) { this.accent = cfg.accent; document.documentElement.style.setProperty('--accent', cfg.accent) }
            this.annotations = Array.isArray(cfg.annotations) ? cfg.annotations : []
            this.applyChromeTheme()
            $('#title').textContent = cfg.title || ''
            $('#subtitle').textContent = cfg.author || ''
            let file = cfg.blob
            if (!file) {
                const r = await fetch(cfg.url)
                if (!r.ok) throw new Error(`The book couldn’t be read (${r.status}).`)
                file = await r.blob()
            }
            trace('file', cfg.name, file?.size)
            const watchdog = setTimeout(() => {
                const r = this.view?.renderer
                trace('still opening after 15 s', JSON.stringify({ book: !!this.book, view: !!this.view, renderer: r?.tagName, pages: r?.pages, page: r?.page, size: r?.size, loc: !!this.loc }))
            }, 15000)
            this.book = await makeAnyBook(file, cfg.name || 'book')
            trace('parsed', this.book?.sections?.length, 'sections')
            const view = document.createElement('foliate-view')
            this.view = view
            $('#book').replaceChildren(view)
            await view.open(this.book)
            trace('view open', view.renderer?.tagName)
            view.addEventListener('load', e => this.onLoad(e.detail))
            view.addEventListener('relocate', e => this.onRelocate(e.detail))
            view.addEventListener('create-overlay', e => this.drawAnnotations(e.detail.index))
            view.addEventListener('draw-annotation', e => this.onDraw(e.detail))
            view.addEventListener('show-annotation', e => this.onShowAnnotation(e.detail))
            view.addEventListener('external-link', e => { e.preventDefault(); post({ type: 'link', url: e.detail.a.href }) })
            view.addEventListener('link', e => this.footnotes.handle(this.book, e)?.catch(err => console.warn(err)))
            this.applyPrefs()
            const meta = this.book.metadata ?? {}
            if (!cfg.title) $('#title').textContent = lang(meta.title) || cfg.name || ''
            if (!cfg.author) $('#subtitle').textContent = people(meta.author)
            const pos = cfg.position ?? {}
            trace('going to', JSON.stringify(pos))
            if (pos.cfi) await view.init({ lastLocation: pos.cfi }).catch(() => this.goToFraction(pos.fraction ?? 0))
            else if (pos.fraction) await this.goToFraction(pos.fraction)
            else await view.init({ showTextStart: true }).catch(() => view.next())
            clearTimeout(watchdog)
            trace('ready', this.loc?.fraction)
            $('#loading').classList.add('gone')
            this.sendInfo()
            this.hideBarsSoon()
        } catch (e) {
            console.error(e)
            trace('failed', String(e?.stack ?? e))
            $('#loading').innerHTML = `<div class="err"><h2>This book can’t be opened</h2><p>${esc(e?.message ?? e)}</p><button class="btn" id="err-close">Close</button></div>`
            $('#err-close').onclick = () => post({ type: 'close' })
            post({ type: 'error', message: String(e?.message ?? e) })
        }
    }

    async sendInfo() {
        const meta = this.book.metadata ?? {}
        let cover = null
        try {
            const blob = await this.book.getCover?.()
            if (blob && blob.size < 3e6) cover = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob) })
        } catch { /* no cover */ }
        post({
            type: 'info', title: lang(meta.title), author: people(meta.author), language: lang(meta.language), description: stripTags(lang(meta.description)),
            publisher: lang(meta.publisher), cover, fixedLayout: !!this.view?.isFixedLayout,
            toc: flatToc(this.book.toc ?? []).map(t => ({ label: t.label, depth: t.depth })),
        })
    }

    setDark(dark) { this.hostDark = !!dark; this.applyPrefs() }

    /** Goes to how far through the book; if that lands on the blank end of a chapter, back one page. */
    async goToFraction(f) {
        await this.view.goToFraction(f)
        await new Promise(r => setTimeout(r, 60))
        const text = this.view.lastLocation?.range?.toString?.().trim()
        if (!text && !this.view.isFixedLayout && (this.view.renderer?.page ?? 0) > 1) await this.view.prev()
    }

    // Text and page settings

    get theme() {
        const t = this.prefs.theme
        return THEMES[t] ? t : this.hostDark ? 'dark' : 'light'
    }

    applyChromeTheme() {
        document.documentElement.dataset.theme = this.theme
        const t = THEMES[this.theme]
        if (t && t.bg !== this.sentBg) { this.sentBg = t.bg; post({ type: 'theme', bg: t.bg, dark: this.theme === 'dark' || this.theme === 'black' }) }
    }

    bookCSS() {
        const p = this.prefs
        const t = THEMES[this.theme]
        const font = FONTS[p.font]?.css
        return `
        @namespace epub "http://www.idpf.org/2007/ops";
        html { color-scheme: ${this.theme === 'dark' || this.theme === 'black' ? 'dark' : 'light'}; }
        html, body { background: ${t.bg} !important; color: ${t.fg} !important; }
        body * { color: inherit; background-color: transparent; }
        ${font ? `body, body p, body div, body span, body li, body blockquote { font-family: ${font} !important; }` : ''}
        html { font-size: ${p.size}% !important; }
        p, li, blockquote, dd, div {
            line-height: ${p.spacing} !important;
            text-align: ${p.justify ? 'justify' : 'start'};
            -webkit-hyphens: ${p.hyphenate ? 'auto' : 'manual'};
            hyphens: ${p.hyphenate ? 'auto' : 'manual'};
            widows: 2; orphans: 2;
        }
        [align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
        a:link, a:visited { color: ${t.link} !important; }
        img, svg, video { max-width: 100%; }
        pre { white-space: pre-wrap !important; }
        aside[epub|type~="endnote"], aside[epub|type~="footnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
        ::selection { background: ${this.accent}55; }
        `
    }

    applyPrefs() {
        this.applyChromeTheme()
        const r = this.view?.renderer
        if (!r) return
        const p = this.prefs
        r.setStyles?.(this.bookCSS())
        r.setAttribute('flow', p.flow)
        const wide = innerWidth >= 700
        r.setAttribute('margin', `${wide ? 56 : 44}px`)
        r.setAttribute('gap', ['4%', '6%', '9%'][p.margin] ?? '6%')
        r.setAttribute('max-inline-size', `${[860, 720, 600][p.margin] ?? 720}px`)
        r.setAttribute('max-column-count', p.spread === 'none' ? '1' : '2')
        r.setAttribute('animated', '')
        // Pages of comics and PDFs keep their colors; dark themes dim them a little.
        if (this.view.isFixedLayout) r.style.filter = this.theme === 'dark' || this.theme === 'black' ? 'brightness(0.88)' : ''
        document.body.style.background = THEMES[this.theme].bg
    }

    setPref(k, v) {
        this.prefs[k] = v
        this.applyPrefs()
        post({ type: 'prefs', prefs: this.prefs })
    }

    // Where you are

    onRelocate(d) {
        this.loc = d
        const { fraction, tocItem, time, location, pageItem } = d
        $('#slider').value = fraction ?? 0
        $('#chapter').textContent = tocItem?.label?.trim() ?? ''
        const mins = time?.section
        $('#left').textContent = mins != null ? (mins < 1 ? 'Less than a minute left in chapter' : `${Math.round(mins)} min left in chapter`) : ''
        const pct = Math.round((fraction ?? 0) * 100)
        const pages = this.view.isFixedLayout ? this.book.sections.length : 0
        $('#percent').textContent = pageItem?.label ? `Page ${pageItem.label} · ${pct}%`
            : pages ? `Page ${(d.index ?? 0) + 1} of ${pages}` : `${pct}%`
        // The running header and footer on each page.
        const r = this.view.renderer
        r.heads?.forEach((h, i) => { h.textContent = i === 0 ? (tocItem?.label?.trim() ?? '') : '' })
        r.feet?.forEach((f, i, all) => { f.textContent = i === all.length - 1 ? `${pct}%` : '' })
        this.updateBookmarkButton()
        clearTimeout(this.relocateTimer)
        this.relocateTimer = setTimeout(() => post({
            type: 'relocate', cfi: d.cfi, fraction: fraction ?? 0, chapter: tocItem?.label?.trim() ?? '', minutesLeftInChapter: mins ?? null,
            minutesLeftInBook: time?.total ?? null, page: pageItem?.label ?? null,
        }), 250)
    }

    onLoad({ doc, index }) {
        trace('section loaded', index)
        doc.addEventListener('keydown', e => this.onKey(e))
        // Taps: the left and right edges turn pages, the middle shows and hides the bars.
        doc.addEventListener('click', e => {
            if (e.defaultPrevented || e.target.closest?.('a[href]')) return
            const sel = doc.getSelection()
            if (sel && !sel.isCollapsed) return
            const frame = doc.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
            const x = e.clientX + frame.left, y = e.clientY + frame.top
            this.lastTap = { x, y }
            if (this.popupOpen) { this.hidePopup(); return }
            setTimeout(() => {
                if (this.annotationTapped) { this.annotationTapped = false; return }
                const w = innerWidth
                if (this.prefs.flow === 'paginated' && x < w * 0.22) this.view.goLeft()
                else if (this.prefs.flow === 'paginated' && x > w * 0.78) this.view.goRight()
                else this.toggleBars()
            }, 20)
        })
        // Selecting text: highlight, note, copy, look up.
        let selTimer = 0
        const onSel = () => {
            clearTimeout(selTimer)
            selTimer = setTimeout(() => {
                const sel = doc.getSelection()
                if (!sel || sel.isCollapsed || !sel.toString().trim()) return
                const range = sel.getRangeAt(0)
                this.showSelectionPopup(doc, index, range)
            }, 350)
        }
        doc.addEventListener('selectionchange', onSel)
        doc.addEventListener('pointerup', onSel)
    }

    onKey(e) {
        if ($('#sheet').hidden === false) { if (e.key === 'Escape') this.closeSheet(); return }
        const k = e.key
        if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); this.view?.goLeft() }
        else if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); this.view?.goRight() }
        else if (k === 'Escape') post({ type: 'close' })
    }

    toggleBars(show) {
        const on = show ?? !document.body.classList.contains('bars')
        document.body.classList.toggle('bars', on)
        post({ type: 'bars', shown: on })
    }

    hideBarsSoon() { clearTimeout(this.barTimer); this.barTimer = setTimeout(() => this.toggleBars(false), 2500) }

    // Highlights and bookmarks

    saveAnnotations() { post({ type: 'annotations', annotations: this.annotations }) }

    drawAnnotations(index) {
        for (const a of this.annotations) {
            if (a.kind !== 'highlight' || !a.cfi) continue
            try {
                const r = this.view.resolveCFI(a.cfi)
                if (r?.index === index) this.view.addAnnotation({ value: a.cfi, color: a.color })
            } catch { /* a place from another edition of the book */ }
        }
    }

    onDraw({ draw, annotation }) {
        const color = annotation.color ?? 'yellow'
        if (color === 'underline') draw(Overlayer.underline, { color: COLORS.underline, width: 2 })
        else draw(Overlayer.highlight, { color: COLORS[color] ?? COLORS.yellow })
    }

    onShowAnnotation({ value, range }) {
        const a = this.annotations.find(x => x.cfi === value)
        if (!a) return
        this.annotationTapped = true
        const rect = range.getBoundingClientRect()
        const frame = range.startContainer.ownerDocument.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
        this.annotationPopup(a, { x: rect.left + frame.left + rect.width / 2, y: rect.top + frame.top, bottom: rect.bottom + frame.top })
    }

    showSelectionPopup(doc, index, range) {
        const cfi = this.view.getCFI(index, range)
        const text = range.toString().trim()
        const rect = range.getBoundingClientRect()
        const frame = doc.defaultView.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 }
        const at = { x: rect.left + frame.left + rect.width / 2, y: rect.top + frame.top, bottom: rect.bottom + frame.top }
        const box = document.createElement('div')
        box.innerHTML = `<div class="prow">${Object.keys(COLORS).map(c => `<button class="dot" data-c="${c}" aria-label="Highlight ${COLOR_NAMES[c]}" style="background:${c === 'underline' ? 'transparent; border-bottom: 3px solid ' + COLORS[c] + '; border-radius: 0' : COLORS[c]}"></button>`).join('')}</div>
        <div class="prow"><button class="act" data-a="note">Note</button><button class="act" data-a="copy">Copy</button><button class="act" data-a="share">Share</button><button class="act" data-a="search">Search</button></div>`
        const make = (color, note = '') => {
            const a = { id: `h${Date.now()}${Math.random().toString(36).slice(2, 6)}`, kind: 'highlight', cfi, text: text.slice(0, 2000), color, note, chapter: this.loc?.tocItem?.label?.trim() ?? '', fraction: this.view.getProgressOf?.(index, range)?.fraction ?? this.loc?.fraction ?? 0, createdAt: Date.now() }
            this.annotations.push(a)
            this.view.addAnnotation({ value: cfi, color })
            this.saveAnnotations()
            doc.getSelection().removeAllRanges()
            return a
        }
        box.querySelectorAll('.dot').forEach(b => b.onclick = () => { make(b.dataset.c); this.hidePopup() })
        box.querySelector('[data-a=note]').onclick = () => { const a = make('yellow'); this.annotationPopup(a, at, true) }
        box.querySelector('[data-a=copy]').onclick = () => { copy(text); doc.getSelection().removeAllRanges(); this.hidePopup(); this.toast('Copied') }
        box.querySelector('[data-a=share]').onclick = () => { post({ type: 'share', text, title: $('#title').textContent, author: $('#subtitle').textContent }); this.hidePopup() }
        box.querySelector('[data-a=search]').onclick = () => { this.hidePopup(); doc.getSelection().removeAllRanges(); this.showSearch(text.slice(0, 80)) }
        this.showPopupAt(at, box)
    }

    annotationPopup(a, at, editNote = false) {
        const box = document.createElement('div')
        box.innerHTML = `<div class="prow">${Object.keys(COLORS).map(c => `<button class="dot${a.color === c ? ' on' : ''}" data-c="${c}" aria-label="${COLOR_NAMES[c]}" style="background:${c === 'underline' ? 'transparent; border-bottom: 3px solid ' + COLORS[c] + '; border-radius: 0' : COLORS[c]}"></button>`).join('')}
        <button class="act" data-a="del" style="margin-left:auto">Remove</button></div>
        <textarea placeholder="Add a note">${esc(a.note)}</textarea>
        <div class="prow"><button class="act" data-a="copy">Copy</button><button class="act" data-a="share">Share</button><button class="act" data-a="done" style="margin-left:auto">Done</button></div>`
        const ta = box.querySelector('textarea')
        const save = () => { if (ta.value !== a.note) { a.note = ta.value; this.saveAnnotations() } }
        box.querySelectorAll('.dot').forEach(b => b.onclick = () => {
            a.color = b.dataset.c
            this.view.addAnnotation({ value: a.cfi, color: a.color })
            box.querySelectorAll('.dot').forEach(x => x.classList.toggle('on', x === b))
            this.saveAnnotations()
        })
        box.querySelector('[data-a=del]').onclick = () => {
            this.view.deleteAnnotation({ value: a.cfi })
            this.annotations = this.annotations.filter(x => x !== a)
            this.saveAnnotations()
            this.hidePopup()
        }
        box.querySelector('[data-a=copy]').onclick = () => { copy(a.text); this.toast('Copied') }
        box.querySelector('[data-a=share]').onclick = () => post({ type: 'share', text: a.text, note: a.note, title: $('#title').textContent, author: $('#subtitle').textContent })
        box.querySelector('[data-a=done]').onclick = () => { save(); this.hidePopup() }
        ta.addEventListener('blur', save)
        this.onPopupClose = save
        this.showPopupAt(at, box)
        if (editNote) setTimeout(() => ta.focus(), 50)
    }

    bookmarkHere() {
        const l = this.loc
        if (!l?.cfi) return null
        return this.annotations.find(a => a.kind === 'bookmark' && this.onThisPage(a.cfi))
    }

    onThisPage(cfi) {
        const here = this.loc?.cfi
        if (!here || !cfi) return false
        try {
            const at = CFI.collapse(cfi)
            return CFI.compare(at, CFI.collapse(here)) >= 0 && CFI.compare(at, CFI.collapse(here, true)) <= 0
        } catch { return false }
    }

    updateBookmarkButton() { $('#btn-mark').setAttribute('aria-pressed', String(!!this.bookmarkHere())) }

    toggleBookmark() {
        const have = this.bookmarkHere()
        if (have) {
            this.annotations = this.annotations.filter(a => a !== have)
            this.toast('Bookmark removed')
        } else if (this.loc?.cfi) {
            const excerpt = this.loc.range?.toString().replace(/\s+/g, ' ').trim().slice(0, 140) ?? ''
            this.annotations.push({ id: `b${Date.now()}`, kind: 'bookmark', cfi: this.loc.cfi, text: excerpt, color: '', note: '', chapter: this.loc.tocItem?.label?.trim() ?? '', fraction: this.loc.fraction ?? 0, createdAt: Date.now() })
            this.toast('Bookmarked')
        }
        this.saveAnnotations()
        this.updateBookmarkButton()
    }

    // Popups and sheets

    showPopupAt(at, content) {
        const p = $('#popup')
        p.replaceChildren(content)
        p.hidden = false
        this.popupOpen = true
        const w = p.offsetWidth, h = p.offsetHeight
        let top = at.y - h - 12
        if (top < 60) top = (at.bottom ?? at.y) + 12
        if (top + h > innerHeight - 10) top = Math.max(10, innerHeight - h - 10)
        p.style.left = `${Math.min(Math.max(10, at.x - w / 2), innerWidth - w - 10)}px`
        p.style.top = `${top}px`
    }

    hidePopup() {
        this.onPopupClose?.()
        this.onPopupClose = null
        $('#popup').hidden = true
        this.popupOpen = false
    }

    openSheet(title, body) {
        $('#sheet-title').textContent = title
        $('#sheet-body').replaceChildren(body)
        $('#sheet').hidden = false
        $('#sheet-scrim').hidden = false
    }

    closeSheet() {
        if (this.sheetKind === 'search' && !this.searchPicked) this.view?.clearSearch()
        this.sheetKind = null
        $('#sheet').hidden = true
        $('#sheet-scrim').hidden = true
    }

    toast(msg) {
        const t = $('#toast')
        t.textContent = msg
        t.hidden = false
        clearTimeout(this.toastTimer)
        this.toastTimer = setTimeout(() => (t.hidden = true), 1800)
    }

    showContents(tab = 'toc') {
        this.view?.clearSearch()
        const body = document.createElement('div')
        const render = which => {
            body.innerHTML = `<div class="tabs"><button data-t="toc" class="${which === 'toc' ? 'on' : ''}">Contents</button><button data-t="marks" class="${which === 'marks' ? 'on' : ''}">Bookmarks</button><button data-t="notes" class="${which === 'notes' ? 'on' : ''}">Highlights</button></div><div class="list"></div>`
            body.querySelectorAll('.tabs button').forEach(b => b.onclick = () => render(b.dataset.t))
            const list = body.querySelector('.list')
            if (which === 'toc') {
                const items = flatToc(this.book.toc ?? [])
                if (!items.length) list.innerHTML = '<div class="empty">This book has no table of contents.</div>'
                const current = this.loc?.tocItem?.href
                for (const t of items) {
                    const b = document.createElement('button')
                    b.className = `row depth${Math.min(t.depth, 2)}${t.href === current ? ' current' : ''}`
                    b.innerHTML = `<span class="grow">${esc(t.label)}</span>`
                    b.onclick = () => { this.view.goTo(t.href); this.closeSheet() }
                    list.append(b)
                }
                list.querySelector('.current')?.scrollIntoView({ block: 'center' })
            } else {
                const kind = which === 'marks' ? 'bookmark' : 'highlight'
                const items = this.annotations.filter(a => a.kind === kind).sort((a, b) => (a.fraction ?? 0) - (b.fraction ?? 0))
                if (!items.length) list.innerHTML = `<div class="empty">${kind === 'bookmark' ? 'Tap the bookmark at the top to mark a page.' : 'Select text to highlight it or add a note.'}</div>`
                for (const a of items) {
                    const b = document.createElement('button')
                    b.className = 'row'
                    b.innerHTML = `${kind === 'highlight' ? `<span class="swatch" style="background:${COLORS[a.color] ?? COLORS.yellow}"></span>` : ''}
                      <span class="grow"><div class="sub">${esc(a.chapter || '')}${a.fraction != null ? ` · ${Math.round(a.fraction * 100)}%` : ''}</div>
                      <div class="${kind === 'highlight' ? 'quote' : ''}">${esc(a.text || 'Bookmark')}</div>${a.note ? `<div class="note">${esc(a.note)}</div>` : ''}</span>`
                    b.onclick = () => { this.view.goTo(a.cfi); this.closeSheet() }
                    list.append(b)
                }
            }
        }
        render(tab)
        this.openSheet('Contents', body)
    }

    showStyle() {
        const body = document.createElement('div')
        const fixed = this.view?.isFixedLayout
        const render = () => {
            const p = this.prefs
            body.innerHTML = `
            <div class="group"><h3>Theme</h3><div class="choices">
              ${['auto', ...Object.keys(THEMES)].map(t => {
                const th = THEMES[t] ?? THEMES[this.hostDark ? 'dark' : 'light']
                return `<button class="themechip${p.theme === t ? ' on' : ''}" data-theme="${t}" style="background:${th.bg};color:${th.fg}" aria-label="${t === 'auto' ? 'Match Ember' : THEMES[t].label}">${t === 'auto' ? 'A' : 'Aa'}</button>`
              }).join('')}
            </div><div class="sub" style="margin:6px 4px 0;font-size:12.5px;color:var(--muted)">${p.theme === 'auto' ? 'Matching Ember’s light or dark' : THEMES[p.theme].label}</div></div>
            ${fixed ? '' : `
            <div class="group"><h3>Text size</h3><div class="stepper"><button data-size="-10" aria-label="Smaller text">A−</button><span class="val">${p.size}%</span><button data-size="10" aria-label="Larger text">A+</button></div></div>
            <div class="group"><h3>Font</h3><div class="choices">${Object.entries(FONTS).map(([k, f]) => `<button class="choice${p.font === k ? ' on' : ''}" data-font="${k}" style="${f.css ? `font-family:${f.css}` : ''}">${f.label}</button>`).join('')}</div></div>
            <div class="group"><h3>Line spacing</h3><div class="choices">${[[1.3, 'Tight'], [1.5, 'Normal'], [1.75, 'Loose'], [2, 'Extra']].map(([v, l]) => `<button class="choice${p.spacing === v ? ' on' : ''}" data-spacing="${v}">${l}</button>`).join('')}</div></div>
            <div class="group"><h3>Margins</h3><div class="choices">${[[0, 'Narrow'], [1, 'Normal'], [2, 'Wide']].map(([v, l]) => `<button class="choice${p.margin === v ? ' on' : ''}" data-margin="${v}">${l}</button>`).join('')}</div></div>
            <div class="group"><h3>Pages</h3><div class="choices">
              <button class="choice${p.flow === 'paginated' ? ' on' : ''}" data-flow="paginated">Turn pages</button>
              <button class="choice${p.flow === 'scrolled' ? ' on' : ''}" data-flow="scrolled">Scroll</button>
            </div></div>
            <div class="group"><div class="choices">
              <button class="choice${p.spread === 'auto' ? ' on' : ''}" data-spread="auto">Two pages when wide</button>
              <button class="choice${p.spread === 'none' ? ' on' : ''}" data-spread="none">Always one page</button>
            </div></div>
            <div class="group">
              <label class="switch"><span>Justify text</span><input type="checkbox" data-bool="justify" ${p.justify ? 'checked' : ''}></label>
              <label class="switch"><span>Hyphenate words</span><input type="checkbox" data-bool="hyphenate" ${p.hyphenate ? 'checked' : ''}></label>
            </div>`}`
            body.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => { this.setPref('theme', b.dataset.theme); render() })
            body.querySelectorAll('[data-size]').forEach(b => b.onclick = () => { this.setPref('size', Math.min(Math.max(p.size + Number(b.dataset.size), 60), 250)); render() })
            body.querySelectorAll('[data-font]').forEach(b => b.onclick = () => { this.setPref('font', b.dataset.font); render() })
            body.querySelectorAll('[data-spacing]').forEach(b => b.onclick = () => { this.setPref('spacing', Number(b.dataset.spacing)); render() })
            body.querySelectorAll('[data-margin]').forEach(b => b.onclick = () => { this.setPref('margin', Number(b.dataset.margin)); render() })
            body.querySelectorAll('[data-flow]').forEach(b => b.onclick = () => { this.setPref('flow', b.dataset.flow); render() })
            body.querySelectorAll('[data-spread]').forEach(b => b.onclick = () => { this.setPref('spread', b.dataset.spread); render() })
            body.querySelectorAll('[data-bool]').forEach(i => i.onchange = () => this.setPref(i.dataset.bool, i.checked))
        }
        render()
        this.openSheet('Text and pages', body)
    }

    showSearch(initial = '') {
        const body = document.createElement('div')
        body.innerHTML = `<form class="searchbox"><input type="search" placeholder="Search this book" aria-label="Search this book" value="${esc(initial)}"></form><div class="list"></div>`
        const input = body.querySelector('input')
        const list = body.querySelector('.list')
        let run = 0
        const go = async () => {
            const q = input.value.trim()
            const mine = ++run
            this.view.clearSearch()
            list.innerHTML = q ? '<div class="empty">Searching…</div>' : ''
            if (!q) return
            let n = 0
            const rows = []
            for await (const r of this.view.search({ query: q, draw: Overlayer.highlight, drawOptions: { color: this.accent } })) {
                if (mine !== run) return
                if (r === 'done') break
                if (r.progress != null) continue
                for (const s of r.subitems ?? []) {
                    n++
                    const b = document.createElement('button')
                    b.className = 'row'
                    const ex = s.excerpt ?? {}
                    b.innerHTML = `<span class="grow"><div class="sub">${esc(r.label ?? '')}</div><div>${esc(ex.pre ?? '')}<mark class="hit">${esc(ex.match ?? q)}</mark>${esc(ex.post ?? '')}</div></span>`
                    b.onclick = () => { this.view.goTo(s.cfi); this.closeSheet() }
                    rows.push(b)
                }
                if (n > 500) break
            }
            if (mine !== run) return
            list.replaceChildren(...rows)
            if (!rows.length) list.innerHTML = `<div class="empty">No matches for “${esc(q)}”.</div>`
        }
        this.searchPicked = false
        list.addEventListener('click', () => { this.searchPicked = true })
        body.querySelector('form').onsubmit = e => { e.preventDefault(); go() }
        let t = 0
        input.oninput = () => { clearTimeout(t); t = setTimeout(go, 450) }
        this.openSheet('Search', body)
        this.sheetKind = 'search'
        setTimeout(() => input.focus(), 60)
        if (initial) go()
    }
}

function flatToc(items, depth = 0, out = []) {
    for (const t of items ?? []) {
        if (t.label?.trim()) out.push({ label: t.label.trim(), href: t.href, depth })
        if (t.subitems) flatToc(t.subitems, depth + 1, out)
    }
    return out
}

function lang(x) {
    if (!x) return ''
    if (typeof x === 'string') return x
    const k = Object.keys(x)
    return x[k[0]] ?? ''
}

function people(x) {
    const one = p => (typeof p === 'string' ? p : lang(p?.name))
    if (!x) return ''
    return (Array.isArray(x) ? x.map(one) : [one(x)]).filter(Boolean).join(', ')
}

function stripTags(s) {
    if (!s) return ''
    return new DOMParser().parseFromString(s, 'text/html').body.textContent?.trim() ?? ''
}

function copy(text) {
    try { navigator.clipboard.writeText(text) } catch { post({ type: 'copy', text }) }
}

const reader = new Reader()
window.emberReader = {
    open: cfg => reader.open(cfg),
    setDark: d => reader.setDark(d),
    goTo: t => reader.view?.goTo(t),
    next: () => reader.view?.goRight(),
    prev: () => reader.view?.goLeft(),
    get location() { return reader.loc ? { cfi: reader.loc.cfi, fraction: reader.loc.fraction } : null },
    /** The phone's Back button: closes an open panel or popup first. True if it did. */
    back() {
        if ($('#sheet').hidden === false) { reader.closeSheet(); return true }
        if (reader.popupOpen) { reader.hidePopup(); return true }
        return false
    },
}
window.reader_for_tests = reader
post({ type: "ready" })

// Opened directly (for checks): reader/index.html?url=…&name=…
const params = new URLSearchParams(location.search)
if (params.get('url')) reader.open({ url: params.get('url'), name: params.get('name') || params.get('url').split('/').pop(), dark: params.has('dark') })
