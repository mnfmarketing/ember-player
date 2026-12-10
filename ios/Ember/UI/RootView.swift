import SwiftUI
import SwiftData

struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.colorScheme) private var scheme
    @State private var shelfName = ""
    @State private var widgets = false

    var body: some View {
        @Bindable var app = app
        let wide = hSize == .regular
        TabView(selection: $app.selectedTab) {
            Tab("Home", systemImage: "house.fill", value: AppTab.home) {
                NavigationStack { HomeView() }
            }
            Tab("Books", systemImage: "books.vertical.fill", value: AppTab.books) {
                NavigationStack { BooksView() }
            }
            Tab("Podcasts", systemImage: "mic.fill", value: AppTab.podcasts) {
                NavigationStack { PodcastsView() }
            }
            // A plain tab (not iOS 26's search tab, which hides the other tabs while you search and
            // leaves no obvious way back): the tab bar stays, and Cancel closes the keyboard.
            Tab("Search", systemImage: "magnifyingglass", value: AppTab.search) {
                NavigationStack { SearchView() }
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .tabBarMinimizeBehavior(.onScrollDown)
        .miniPlayer(!wide && app.player.loaded != nil)
        // iPad: the player is a bar along the bottom (screens end above it), as in Apple Music.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if wide, app.player.loaded != nil {
                PlayerBar(wide: true) { app.playerOpen = true }
                    .background(.bar)
                    .overlay(alignment: .top) { Divider() }
            }
        }
        .fullScreenCover(isPresented: Binding(get: { app.playerOpen && !wide }, set: { app.playerOpen = $0 })) { PlayerView() }
        .background { Color.clear.fullScreenCover(isPresented: $app.carModeOpen) { CarModeView() } }
        // The ebook reader takes the whole screen.
        .background { Color.clear.fullScreenCover(item: $app.reading) { r in ReaderScreen(route: r) } }
        .sheet(item: Binding(get: { app.settings.rateOnFinish ? app.player.finished.map(FinishedItem.init) : nil },
                             set: { if $0 == nil { app.player.finished = nil } })) { f in
            FinishedSheet(bookID: f.id).presentationDetents([.height(520), .large])
        }
        // iPad: a bigger sheet, so Settings has room for its list beside the open page.
        .sheet(isPresented: $app.profileOpen) { ProfileView().presentationSizing(.page) }
        .alert(
            app.sync.prompt.map { "Continue from your \($0.deviceName)?" } ?? "",
            isPresented: Binding(get: { app.sync.prompt != nil }, set: { _ in }),
            presenting: app.sync.prompt
        ) { _ in
            Button("Stay here", role: .cancel) { app.sync.answer(go: false) }
            Button("Go there") { app.sync.answer(go: true) }
        } message: { p in
            Text("You're at \(spot(p.bookID, p.positionMs)) on your \(p.deviceName)\(p.at > 0 ? " (\(ago(p.at)))" : "").")
        }
        .alert("New shelf", isPresented: Binding(get: { app.newShelfFor != nil }, set: { if !$0 { app.newShelfFor = nil } })) {
            TextField("Name", text: $shelfName)
            Button("Cancel", role: .cancel) { app.newShelfFor = nil }
            Button("Add") {
                let name = shelfName.trimmingCharacters(in: .whitespaces)
                if !name.isEmpty, let id = app.newShelfFor {
                    let shelf = Shelf(name: name)
                    shelf.books = [id]
                    app.library.context.insert(shelf)
                    app.library.changed()
                }
                shelfName = ""
                app.newShelfFor = nil
            }
        }
        .overlay(alignment: .top) { NoticeToast() }
        .sheet(isPresented: $widgets) { WidgetPreviews() }
        .sheet(item: Binding(get: { app.testSheet.map(FinishedItem.init) }, set: { if $0 == nil { app.testSheet = nil } })) { s in
            TestSheet(name: s.id)
        }
        .tint(Theme.accent(settings: app.settings, bookColor: app.player.loaded?.color, dark: scheme == .dark))
        // iPad: tapping the bar slides the player up from the bottom.
        .playerSheet(open: Binding(get: { app.playerOpen && wide && app.player.loaded != nil }, set: { app.playerOpen = $0 }))
        .task(id: app.testRoute) { openTestRoute() }
    }

    private func spot(_ bookID: String, _ ms: Int64) -> String {
        let ch = app.library.chapters(bookID).last { $0.startMs <= ms }
        return ch.map { "\($0.title) · \(Fmt.clock(ms - $0.startMs))" } ?? Fmt.clock(ms)
    }

    private func ago(_ at: Int64) -> String { Clock.now - at < 60_000 ? "just now" : Fmt.ago(at) }

    /// The simulator checks open screens with -EmberRoute.
    private func openTestRoute() {
        guard let r = app.testRoute else { return }
        switch r {
        case "books": app.selectedTab = .books
        case "podcasts": app.selectedTab = .podcasts
        case "search": app.selectedTab = .search
        case "player": app.playerOpen = true
        case "read": app.reading = ReadRoute(id: app.settings.lastBookID ?? "demo-0")
        case "read-fb2": app.reading = ReadRoute(id: "demo-ebook-fb2")
        case "read-pdf": app.reading = ReadRoute(id: "demo-ebook-pdf")
        case "read-cbz": app.reading = ReadRoute(id: "demo-ebook-cbz")
        case "ebooks":
            app.selectedTab = .books
            UserDefaults.standard.set("4", forKey: "booksFilters")
        case "ebook-book":
            app.selectedTab = .home
            app.openBook = BookRoute(id: "demo-ebook-fb2")
        case "profile": app.profileOpen = true
        case "car": app.carModeOpen = true
        case "widgets": widgets = true
        case "clip":
            app.playerOpen = true
            app.testPlayerSheet = "clip"
        case "finished":
            app.selectedTab = .home
            app.player.finished = app.settings.lastBookID ?? "demo-0"
        case "downloads":
            app.selectedTab = .books
            app.openDownloads = true
        case let s where s.hasPrefix("settings"):
            // "settings" (the list) or "settings-playback" (a page).
            app.openSettings = SettingsTarget(section: SettingsSection(rawValue: String(r.dropFirst("settings-".count))))
            app.profileOpen = true
        case "book":
            app.selectedTab = .home
            app.openBook = BookRoute(id: app.settings.lastBookID ?? "demo-0")
        case "show":
            app.selectedTab = .podcasts
            if let p = app.podcasts.podcasts().first { app.openShow = ShowRoute(id: p.id) }
        default: app.selectedTab = .home
        }
    }
}

/// The glass bar above the tabs: what's playing, play/pause and skip forward. Tap to open the player.
struct MiniPlayer: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    var body: some View {
        if let l = player.loaded {
            HStack(spacing: 10) {
                CoverView(file: l.coverFile, title: l.title, color: l.color, corner: 7)
                    .frame(width: 36, height: 36)
                VStack(alignment: .leading, spacing: 1) {
                    Text(l.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                    if placement != .inline {
                        Text(subtitle(l)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                if let s = player.sleep.shortLabel, placement != .inline {
                    Label(s, systemImage: "moon.fill").font(.caption.weight(.semibold)).labelStyle(.titleAndIcon)
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(.quaternary, in: Capsule())
                }
                if player.speed != 1, placement != .inline {
                    Text(Fmt.speed(player.speed)).font(.caption.weight(.semibold)).foregroundStyle(Color.accentColor).monospacedDigit()
                }
                Button { player.toggle() } label: {
                    Image(systemName: player.isPlaying ? "pause.fill" : "play.fill").font(.title3)
                        .frame(width: 36, height: 36)
                }
                .accessibilityLabel(player.isPlaying ? "Pause" : "Play")
                Button { player.skip(seconds: app.settings.skipForwardSec) } label: {
                    Image(systemName: "goforward.\(app.settings.skipForwardSec)").font(.title3)
                        .frame(width: 36, height: 36)
                }
                .accessibilityLabel("Skip forward \(app.settings.skipForwardSec) seconds")
            }
            .padding(.horizontal, 10)
            .contentShape(Rectangle())
            .onTapGesture { app.playerOpen = true }
            .tint(.primary)
        } else {
            HStack {
                Image(systemName: "flame.fill").foregroundStyle(Theme.ember)
                Text("Pick a book to start").font(.subheadline).foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.horizontal, 14)
        }
    }

    private func subtitle(_ l: Player.Loaded) -> String {
        // Time left in the chapter, or how far through the book (the player's choice).
        let tail = app.settings.showPercent
            ? "\(l.durationMs > 0 ? Int(player.positionMs * 100 / l.durationMs) : 0)%"
            : "\(Fmt.duration(Int64(Double(max(player.chapterEnd - player.positionMs, 0)) / player.speed))) left"
        if let ch = player.chapter { return "\(ch.title) · \(tail)" }
        return l.subtitle
    }
}

/// One-off messages from the player ("Bookmarked at 12:03", "Up Next: …") and the Go back offer.
struct NoticeToast: View {
    @Environment(Player.self) private var player
    @State private var shown: String?
    @State private var jump: Player.Jump?

    var body: some View {
        VStack(spacing: 8) {
            if let shown {
                Text(shown)
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .glassEffect(.regular, in: Capsule())
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            if let jump {
                HStack(spacing: 12) {
                    Text("Moved from \(Fmt.clock(jump.fromMs))").font(.subheadline)
                    Button("Go back") {
                        player.seek(to: jump.fromMs, logged: false)
                        self.jump = nil
                    }
                    .font(.subheadline.weight(.semibold))
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .glassEffect(.regular, in: Capsule())
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .padding(.top, 8)
        .animation(.spring(duration: 0.35), value: shown)
        .animation(.spring(duration: 0.35), value: jump)
        .onChange(of: player.notice) { _, n in
            guard let n else { return }
            shown = n
            player.notice = nil
            Task {
                try? await Task.sleep(for: .seconds(3))
                if shown == n { shown = nil }
            }
        }
        .onChange(of: player.lastJump) { _, j in
            guard let j else { return }
            jump = j
            player.lastJump = nil
            Task {
                try? await Task.sleep(for: .seconds(6))
                if jump == j { jump = nil }
            }
        }
    }
}

/// The round avatar at the top right of each tab: your photo, or your first letter.
struct ProfileButton: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Button { app.profileOpen = true } label: { Avatar(size: 30) }
            .accessibilityLabel("Profile")
    }
}

struct Avatar: View {
    @Environment(AppModel.self) private var app
    var size: CGFloat

    var body: some View {
        let _ = app.settings.profilePhotoAt
        Group {
            if let img = ProfilePhoto.image() {
                Image(uiImage: img).resizable().scaledToFill()
            } else if let first = app.settings.profileName.trimmingCharacters(in: .whitespaces).first {
                Text(String(first).uppercased())
                    .font(.system(size: size * 0.46, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.ember)
            } else {
                Image(systemName: "person.crop.circle.fill").resizable().foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }
}

private extension View {
    /// The mini player above the tab bar. Hidden (not an empty glass bar) when nothing is loaded or the iPad shows the player column.
    @ViewBuilder
    func miniPlayer(_ show: Bool) -> some View {
        if #available(iOS 26.1, *) {
            tabViewBottomAccessory(isEnabled: show) { MiniPlayer() }
        } else if show {
            tabViewBottomAccessory { MiniPlayer() }
        } else {
            self
        }
    }
}


/// Screens the simulator checks open directly (-EmberSheet name).
private struct TestSheet: View {
    @Environment(AppModel.self) private var app
    let name: String

    var body: some View {
        let book = app.settings.lastBookID ?? "demo-0"
        if name == "addebook", let p = testPick() {
            AddEbookSheet(pick: p) {}
        } else {
        NavigationStack {
            switch name {
            case "recap": RecapView()
            case "quote":
                if let c = app.library.clips().last { QuoteCardView(source: CardSource(clip: c)) }
            case "clips": ClipsView()
            case "newclip": ClipSheet()
            case "edit": EditBookView(bookID: book)
            case "chapters": ChapterEditorView(bookID: book)
            case "merge": MergeSheet(bookID: book)
            case "external": AddExternalView()
            case "notes": NotesExportView()
            case "lookup": BookInfoSheet(title: "Project Hail Mary", author: "Andy Weir") { _ in }
            default: Text(name)
            }
        }
        }
    }

    /// Add an ebook, as if you'd picked the first demo audiobook's EPUB.
    private func testPick() -> Library.EbookPick? {
        guard let b = app.library.book("demo-0") else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(b.title).epub")
        if !FileManager.default.fileExists(atPath: url.path) { try? DemoEbooks.epub(title: b.title, author: b.author).write(to: url) }
        return app.library.inspectEbook(url)
    }
}
