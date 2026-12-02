// The demo (address ending in ?demo) keeps everything apart from your own library and settings.
export const DEMO = new URLSearchParams(location.search).has('demo')
export const lsKey = (k: string) => (DEMO ? 'ember-demo.' : 'ember.') + k
