// Newer JavaScript the reader and pdf.js use (2023–2024), filled in for older web engines (Android
// System WebView before 117, iOS before 17.4). Loaded by index.html and by the PDF worker.
;(function (g) {
    if (!Object.groupBy) {
        Object.groupBy = function (items, fn) {
            var o = Object.create(null), i = 0
            for (var x of items) { var k = fn(x, i++); (o[k] || (o[k] = [])).push(x) }
            return o
        }
    }
    if (!Map.groupBy) {
        Map.groupBy = function (items, fn) {
            var m = new Map(), i = 0
            for (var x of items) { var k = fn(x, i++); if (!m.has(k)) m.set(k, []); m.get(k).push(x) }
            return m
        }
    }
    if (!Promise.try) {
        Promise.try = function (fn) {
            var args = Array.prototype.slice.call(arguments, 1)
            return new Promise(function (resolve) { resolve(fn.apply(undefined, args)) })
        }
    }
    if (!Promise.withResolvers) {
        Promise.withResolvers = function () {
            var resolve, reject
            var promise = new Promise(function (a, b) { resolve = a; reject = b })
            return { promise: promise, resolve: resolve, reject: reject }
        }
    }
})(typeof self !== 'undefined' ? self : globalThis);
