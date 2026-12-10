import SwiftUI
import WebKit

struct ReadRoute: Identifiable, Hashable {
    var id: String
    /// A place to open at (a highlight's), instead of where you left off.
    var at: String? = nil
}

/// The ebook reader. Pages are drawn by Ember's reader (reader/ in the repo, the same one the Fold and the
/// web version use), served from inside the app: nothing is loaded from the internet. Tap the middle of a
/// page to show or hide the bars; the player shows and hides with them, like Kindle.
struct ReaderScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @Environment(\.horizontalSizeClass) private var hSize
    let route: ReadRoute

    @State private var file: URL?
    @State private var problem: String?
    @State private var attempt = 0
    @State private var fromDrive = false
    @State private var pageBg: Color?
    @State private var chrome = true
    @State private var barHeight: CGFloat = 0
    @State private var playerOpen = false
    @State private var shared: SharedText?

    private var wide: Bool { hSize == .regular }
    private var showBar: Bool { chrome && player.loaded != nil }

    var body: some View {
        let dark = scheme == .dark
        ZStack(alignment: .bottom) {
            (pageBg ?? (dark ? Color(hex: 0x1B1B1D) : Color(hex: 0xFBFAF7))).ignoresSafeArea()
            if let problem {
                VStack(spacing: 12) {
                    Text("This book can't be opened").font(.title3.weight(.semibold))
                    Text(problem).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button("Try again") { attempt += 1 }.buttonStyle(.borderedProminent)
                    Button("Close") { dismiss() }
                }
                .padding(32)
                .frame(maxHeight: .infinity)
            } else if let file, let b = app.library.book(route.id) {
                ReaderWeb(
                    file: file,
                    config: app.library.readerConfig(b, url: ReaderScheme.bookURL(file).absoluteString, name: app.library.ebookName(b) ?? file.lastPathComponent,
                                                     dark: dark, accent: accentHex(dark: dark), at: route.at),
                    dark: dark,
                    bottomCover: showBar ? barHeight : 0,
                    onMessage: handle
                )
                // Inside the safe area (the page's color fills the edges): the web view doesn't report the
                // notch and home indicator to the reader, so its bars would end up under them.
            } else {
                VStack(spacing: 14) {
                    ProgressView()
                    if fromDrive { Text("Getting the book from Google Drive").foregroundStyle(.secondary) }
                }
                .frame(maxHeight: .infinity)
            }
            if showBar {
                Group {
                    if wide {
                        PlayerBar(wide: true) { playerOpen = true }
                            .background(.bar)
                            .overlay(alignment: .top) { Divider() }
                    } else {
                        PlayerBar(wide: false) { playerOpen = true }
                            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                            .padding(.horizontal, 10)
                            .padding(.bottom, 4)
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 + (wide ? 0 : 4) }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.22), value: showBar)
        .task(id: attempt) { await load() }
        .fullScreenCover(isPresented: Binding(get: { playerOpen && !wide }, set: { playerOpen = $0 })) { PlayerView() }
        .playerSheet(open: Binding(get: { playerOpen && wide && player.loaded != nil }, set: { playerOpen = $0 }))
        .sheet(item: $shared) { s in ReaderShareSheet(items: [s.text]) }
    }

    private func load() async {
        problem = nil
        file = nil
        guard let b = app.library.book(route.id) else {
            problem = "This book isn't in your library any more."
            return
        }
        fromDrive = b.ebook?.hasPrefix("drive:") == true && DriveTrack(b.ebook ?? "")?.local == nil
        let r = await app.library.ebookFile(b)
        if let u = r.url { file = u } else { problem = r.problem ?? "The ebook can't be found." }
    }

    private func accentHex(dark: Bool) -> String {
        let c = UIColor(Theme.accent(settings: app.settings, bookColor: nil, dark: dark))
        var r: CGFloat = 0, g: CGFloat = 0, bl: CGFloat = 0, a: CGFloat = 0
        c.getRed(&r, green: &g, blue: &bl, alpha: &a)
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(bl * 255))
    }

    private func handle(_ msg: [String: Any]) {
        switch msg["type"] as? String {
        case "close": dismiss()
        case "bars": chrome = (msg["shown"] as? Bool) ?? true
        case "relocate":
            let fraction = (msg["fraction"] as? Double) ?? Double(int64(msg["fraction"]))
            app.library.saveReadPlace(route.id, cfi: (msg["cfi"] as? String) ?? "", fraction: fraction)
        case "annotations": app.library.saveEbookNotes(route.id, (msg["annotations"] as? [[String: Any]]) ?? [])
        case "prefs":
            if let p = msg["prefs"], let d = try? JSONSerialization.data(withJSONObject: p), let s = String(data: d, encoding: .utf8) { app.settings.readerPrefs = s }
        case "info": app.library.learnFromEbook(route.id, msg)
        case "share":
            var t = "“\((msg["text"] as? String) ?? "")”"
            if let title = msg["title"] as? String, !title.isEmpty { t += "\n— \(title)" + (((msg["author"] as? String).map { $0.isEmpty ? "" : ", \($0)" }) ?? "") }
            if let note = msg["note"] as? String, !note.isEmpty { t += "\n\n\(note)" }
            shared = SharedText(text: t)
        case "copy": UIPasteboard.general.string = msg["text"] as? String
        case "link": if let s = msg["url"] as? String, let u = URL(string: s) { UIApplication.shared.open(u) }
        case "theme":
            if let hex = (msg["bg"] as? String)?.dropFirst(), let v = Int(hex, radix: 16) { pageBg = Color(hex: v) }
        default: break
        }
    }
}

private struct SharedText: Identifiable {
    let id = UUID()
    var text: String
}

private struct ReaderShareSheet: UIViewControllerRepresentable {
    var items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// The web view the reader runs in.
private struct ReaderWeb: UIViewRepresentable {
    var file: URL
    var config: [String: Any]
    var dark: Bool
    var bottomCover: CGFloat
    var onMessage: ([String: Any]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let c = context.coordinator
        let cfg = WKWebViewConfiguration()
        c.scheme.book = file
        cfg.setURLSchemeHandler(c.scheme, forURLScheme: ReaderScheme.name)
        cfg.userContentController.add(WeakHandler(c), name: "ember")
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = .all
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.isOpaque = false
        w.backgroundColor = .clear
        w.scrollView.backgroundColor = .clear
        w.scrollView.contentInsetAdjustmentBehavior = .never
        w.scrollView.bounces = false
        w.allowsBackForwardNavigationGestures = false
        w.navigationDelegate = c
        w.isInspectable = true
        c.web = w
        w.load(URLRequest(url: ReaderScheme.pageURL))
        return w
    }

    func updateUIView(_ w: WKWebView, context: Context) {
        let c = context.coordinator
        c.parent = self
        if c.sentDark != dark, c.opened {
            c.sentDark = dark
            w.evaluateJavaScript("window.emberReader && window.emberReader.setDark(\(dark))")
        }
        if c.sentCover != bottomCover {
            c.sentCover = bottomCover
            w.evaluateJavaScript("document.documentElement.style.setProperty('--host-bottom','\(Int(bottomCover))px')")
        }
    }

    static func dismantleUIView(_ w: WKWebView, coordinator: Coordinator) {
        w.configuration.userContentController.removeScriptMessageHandler(forName: "ember")
        w.stopLoading()
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        var parent: ReaderWeb
        let scheme = ReaderScheme()
        weak var web: WKWebView?
        var opened = false
        var sentDark: Bool?
        var sentCover: CGFloat = -1

        init(_ p: ReaderWeb) {
            parent = p
            sentDark = p.dark
        }

        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let msg = message.body as? [String: Any] else { return }
            if msg["type"] as? String == "ready" {
                guard let w = web, !opened else { return }
                opened = true
                let json = (try? JSONSerialization.data(withJSONObject: parent.config)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                sentCover = parent.bottomCover
                w.evaluateJavaScript("document.documentElement.style.setProperty('--host-bottom','\(Int(parent.bottomCover))px');window.emberReader.open(\(json))")
                // The simulator checks: the bars (and the player with them) shown, as after a tap in the middle.
                if UserDefaults.standard.bool(forKey: "EmberReaderBars") {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 7) { [weak w] in w?.evaluateJavaScript("window.reader_for_tests && window.reader_for_tests.toggleBars(true)") }
                }
                return
            }
            parent.onMessage(msg)
        }

        /// Chapters show in frames of their own (blob: and about: pages): those stay. Only a link you
        /// tap that leaves the book opens in Safari.
        @MainActor
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            if action.targetFrame?.isMainFrame == true, let u = action.request.url, ["http", "https", "mailto"].contains(u.scheme ?? "") {
                UIApplication.shared.open(u, options: [:], completionHandler: nil)
                return .cancel
            }
            return .allow
        }
    }
}

/// Keeps the web view from holding on to the reader (WKUserContentController retains its handlers).
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(ucc, didReceive: message)
    }
}

/// Serves the reader's own files (from the app) and the book (from the device) at ember-reader:// addresses.
final class ReaderScheme: NSObject, WKURLSchemeHandler {
    static let name = "ember-reader"
    static let pageURL = URL(string: "\(name)://app/reader/index.html")!
    static func bookURL(_ file: URL) -> URL {
        URL(string: "\(name)://app/book/" + (file.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "book"))!
    }

    var book: URL?
    private var stopped = Set<ObjectIdentifier>()
    private let root = Bundle.main.url(forResource: "reader", withExtension: nil)

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let path = url.path
        let file: URL?
        if path.hasPrefix("/book/") {
            file = book
        } else if path.hasPrefix("/reader/"), let root {
            let rel = String(path.dropFirst("/reader/".count))
            let f = root.appendingPathComponent(rel).standardizedFileURL
            file = f.path.hasPrefix(root.standardizedFileURL.path) ? f : nil
        } else {
            file = nil
        }
        let id = ObjectIdentifier(task)
        DispatchQueue.global(qos: .userInitiated).async {
            let data = file.flatMap { try? Data(contentsOf: $0, options: .mappedIfSafe) }
            DispatchQueue.main.async {
                guard !self.stopped.contains(id) else { self.stopped.remove(id); return }
                guard let data else {
                    let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
                    task.didReceive(r)
                    task.didReceive(Data())
                    task.didFinish()
                    return
                }
                let headers = ["Content-Type": path.hasPrefix("/book/") ? "application/octet-stream" : Self.mime(path),
                               "Content-Length": "\(data.count)", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache"]
                task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
                task.didReceive(data)
                task.didFinish()
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { stopped.insert(ObjectIdentifier(task)) }

    static func mime(_ path: String) -> String {
        switch (path as NSString).pathExtension.lowercased() {
        case "js", "mjs": return "text/javascript"
        case "css": return "text/css"
        case "html": return "text/html"
        case "json": return "application/json"
        case "wasm": return "application/wasm"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "woff2": return "font/woff2"
        case "bcmap": return "application/octet-stream"
        default: return "application/octet-stream"
        }
    }
}
