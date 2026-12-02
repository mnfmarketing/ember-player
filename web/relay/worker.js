// Ember's feed relay (a free Cloudflare Worker). It fetches public podcast feeds and book-catalog
// pages that don't allow browsers, for Ember's web address only. It holds no keys and keeps nothing.
const ALLOWED_ORIGINS = ['https://mnfmarketing.github.io', 'http://localhost:5173', 'http://localhost:4173']

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || ''
    const cors = { 'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], 'Vary': 'Origin' }
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } })
    if (request.method !== 'GET' || !ALLOWED_ORIGINS.includes(origin)) return new Response('Not allowed', { status: 403, headers: cors })
    const target = new URL(request.url).searchParams.get('url') || ''
    let u
    try { u = new URL(target) } catch { return new Response('Bad address', { status: 400, headers: cors }) }
    if (!/^https?:$/.test(u.protocol)) return new Response('Bad address', { status: 400, headers: cors })
    const r = await fetch(u.toString(), { headers: { 'User-Agent': 'Ember-Audiobooks/1.0', Accept: '*/*' }, redirect: 'follow' })
    const type = r.headers.get('Content-Type') || ''
    // Feeds and catalog answers only (no audio or pages): keeps it from being used as a general proxy.
    if (!/xml|rss|atom|json|text\/plain/i.test(type)) return new Response('Not a feed', { status: 415, headers: cors })
    const len = Number(r.headers.get('Content-Length') || 0)
    if (len > 15e6) return new Response('Too big', { status: 413, headers: cors })
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'max-age=600' } })
  },
}
