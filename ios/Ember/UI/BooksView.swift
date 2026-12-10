import SwiftUI
import SwiftData
import UniformTypeIdentifiers

struct BooksView: View {
    @Environment(AppModel.self) private var app
    @Query(sort: [SortDescriptor(\Book.addedAt, order: .reverse)]) private var books: [Book]
    /// Chips that are on, comma-separated tags (1 listening, 2 not started, 3 finished, 4 ebooks); "" = All.
    @AppStorage("booksFilters") private var filters = ""
    @AppStorage("booksSort") private var sort = "recent"
    /// 0 All, 1 Series, 2 Authors (or narrators).
    @AppStorage("booksView") private var view = 0
    @State private var picking = false
    @State private var addingExternal = false
    @State private var addingEbook = false
    @Environment(\.horizontalSizeClass) private var hSize

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Picker("Show", selection: $view) {
                    Text("All").tag(0)
                    Text("Series").tag(1)
                    Text("Authors").tag(2)
                }
                .pickerStyle(.segmented)
                // Chips like the Fold's: each turns on and off, and several can be on
                // (Listening + Not started hides finished books). All turns them all off.
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Self.chips, id: \.tag) { f in
                            let on = f.tag == 0 ? picked.isEmpty : picked.contains(f.tag)
                            Button { toggle(f.tag) } label: {
                                Text(f.label).font(.subheadline.weight(.medium)).padding(.horizontal, 4)
                            }
                            .buttonStyle(FilterChipStyle(selected: on))
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }

                // iPad tucks the toolbar's Downloads button into its overflow menu, so show what's downloading here.
                if hSize == .regular { DownloadingBar() }

                if let s = app.library.scanning {
                    Label("Looking for books in \(s)…", systemImage: "magnifyingglass").font(.subheadline).foregroundStyle(.secondary)
                }
                if books.isEmpty {
                    ContentUnavailableView {
                        Label("No books yet", systemImage: "books.vertical")
                    } description: {
                        Text("Add a folder of audiobooks from the Files app: On My iPhone, iCloud Drive or another place you keep them.")
                    } actions: {
                        Button("Add a folder") { picking = true }.buttonStyle(.glassProminent)
                    }
                    .padding(.top, 40)
                } else {
                    switch view {
                    case 1: seriesGrid
                    case 2: peopleList
                    default:
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 18) {
                            ForEach(shown) { b in
                                NavigationLink(value: BookRoute(id: b.id)) { BookTile(book: b) }
                                    .buttonStyle(.plain)
                                    .bookMenu(b)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .navigationTitle("Books")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    Picker("Sort", selection: $sort) {
                        Label("Recently played", systemImage: "clock").tag("recent")
                        Label("Recently added", systemImage: "plus.circle").tag("added")
                        Label("Title", systemImage: "textformat").tag("title")
                        Label("Author", systemImage: "person").tag("author")
                        Label("Progress", systemImage: "chart.bar").tag("progress")
                    }
                    if view == 2 {
                        Picker("People", selection: Bindable(app.settings).byNarrator) {
                            Label("Authors", systemImage: "person").tag(false)
                            Label("Narrators", systemImage: "waveform").tag(true)
                        }
                    }
                } label: { Image(systemName: "line.3.horizontal.decrease") }
                .accessibilityLabel("Sort")
                Button { app.openDownloads = true } label: { DownloadIcon() }
                Menu {
                    Button { picking = true } label: { Label("Add a folder", systemImage: "folder.badge.plus") }
                    Button { addingEbook = true } label: { Label("Add an ebook", systemImage: "book.badge.plus") }
                    Button { addingExternal = true } label: { Label("Add from Audible, Libby or Spotify", systemImage: "arrow.up.forward.app") }
                } label: { Image(systemName: "plus") }
                .accessibilityLabel("Add books")
            }
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
            ToolbarItem(placement: .topBarTrailing) { ProfileButton() }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { result in
            if case .success(let url) = result { Task { await app.library.addFolder(url) } }
        }
        .sheet(isPresented: $addingExternal) { AddExternalView() }
        // (Its own view: two file pickers on one view would stop one of them working.)
        .background { Color.clear.ebookAdder(isPresented: $addingEbook) }
        .navigationDestination(for: BookRoute.self) { BookView(bookID: $0.id) }
        .navigationDestination(for: CollectionRoute.self) { CollectionView(route: $0) }
        .navigationDestination(item: Binding(get: { app.selectedTab == .books ? app.openBook : nil }, set: { app.openBook = $0 })) { BookView(bookID: $0.id) }
        .navigationDestination(isPresented: Binding(get: { app.openDownloads }, set: { app.openDownloads = $0 })) { DownloadsView() }
    }

    static let chips: [(tag: Int, label: String)] = [
        (0, "All"), (1, "Listening"), (2, "Not started"), (3, "Finished"), (4, "Ebooks"),
    ]

    private var picked: Set<Int> { Set(filters.split(separator: ",").compactMap { Int($0) }.filter { (1...4).contains($0) }) }

    private func toggle(_ tag: Int) {
        var next = picked
        if tag == 0 { next = [] } else if next.contains(tag) { next.remove(tag) } else { next.insert(tag) }
        filters = next.sorted().map(String.init).joined(separator: ",")
    }

    /// Books that match the chips.
    private var filtered: [Book] {
        let on = picked
        var statuses: Set<Int> = []
        if on.contains(1) { statuses.insert(Book.statusInProgress) }
        if on.contains(2) { statuses.insert(Book.statusNew) }
        if on.contains(3) { statuses.insert(Book.statusFinished) }
        let list = statuses.isEmpty ? books : books.filter { statuses.contains($0.status) }
        // Ebooks: books that are only ebooks, and audiobooks that have their ebook.
        return on.contains(4) ? list.filter { $0.isEbookOnly || $0.hasEbook } : list
    }

    /// Each series with a book that matches the chips, as a stack (counts are for the whole series).
    @ViewBuilder private var seriesGrid: some View {
        let matching = Set(filtered.map { Collections.seriesKey($0.series) }.filter { !$0.isEmpty })
        let groups = Dictionary(grouping: books.filter { matching.contains(Collections.seriesKey($0.series)) }) { Collections.seriesKey($0.series) }
            .values.map { g in g.sorted { ($0.seriesIndex ?? .greatestFiniteMagnitude) < ($1.seriesIndex ?? .greatestFiniteMagnitude) } }
        let ordered: [[Book]] = {
            switch sort {
            case "recent": return groups.sorted { ($0.map(\.lastPlayedAt).max() ?? 0) > ($1.map(\.lastPlayedAt).max() ?? 0) }
            case "added": return groups.sorted { ($0.map(\.addedAt).max() ?? .distantPast) > ($1.map(\.addedAt).max() ?? .distantPast) }
            case "author": return groups.sorted { ($0[0].author.lowercased(), $0[0].series.lowercased()) < ($1[0].author.lowercased(), $1[0].series.lowercased()) }
            case "progress": return groups.sorted { $0.map(\.progress).reduce(0, +) / Double($0.count) > $1.map(\.progress).reduce(0, +) / Double($1.count) }
            default: return groups.sorted { $0[0].series.localizedStandardCompare($1[0].series) == .orderedAscending }
            }
        }()
        if ordered.isEmpty {
            ContentUnavailableView("No series", systemImage: "square.stack", description: Text("Add a series name and number in a book's Edit details, and Ember groups them here."))
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 18) {
                ForEach(ordered, id: \.first!.id) { g in
                    NavigationLink(value: CollectionRoute(kind: .series, name: g[0].series.trimmingCharacters(in: .whitespaces))) {
                        SeriesStackTile(name: g[0].series.trimmingCharacters(in: .whitespaces), books: g)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    /// Authors, or narrators (a book read by two shows under both).
    @ViewBuilder private var peopleList: some View {
        let byNarrator = app.settings.byNarrator
        let keys: (Book) -> [String] = byNarrator ? { Collections.narrators($0) } : { $0.author.isEmpty ? [] : [$0.author] }
        let matching = Set(filtered.flatMap(keys))
        let groups = Dictionary(grouping: books.flatMap { b in keys(b).map { ($0, b) } }.filter { matching.contains($0.0) }, by: \.0)
            .map { ($0.key, $0.value.map(\.1)) }
            .sorted { $0.0.localizedStandardCompare($1.0) == .orderedAscending }
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(groups, id: \.0) { name, list in
                NavigationLink(value: CollectionRoute(kind: byNarrator ? .narrator : .author, name: name)) {
                    HStack(spacing: 12) {
                        CoverView(file: list[0].coverFile, title: list[0].displayTitle, color: list[0].coverColor, corner: 6).frame(width: 48, height: 48)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name).font(.body.weight(.medium)).foregroundStyle(.primary)
                            Text("\(list.count) \(list.count == 1 ? "book" : "books") · \(list.filter { $0.status == Book.statusFinished }.count) finished").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Divider()
            }
        }
    }

    private var shown: [Book] {
        var list = filtered
        switch sort {
        case "recent": list.sort { ($0.lastPlayedAt, $0.addedAt) > ($1.lastPlayedAt, $1.addedAt) }
        case "title": list.sort { $0.displayTitle.localizedStandardCompare($1.displayTitle) == .orderedAscending }
        case "author": list.sort { ($0.author.lowercased(), $0.title.lowercased()) < ($1.author.lowercased(), $1.title.lowercased()) }
        case "progress": list.sort { $0.progress > $1.progress }
        default: break
        }
        return list
    }
}

struct FilterChipStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 12).padding(.vertical, 7)
            .foregroundStyle(Color.primary)
            .background(selected ? AnyShapeStyle(Color.accentColor.opacity(0.32)) : AnyShapeStyle(.fill.tertiary), in: Capsule())
            .overlay(Capsule().strokeBorder(selected ? Color.accentColor : .clear, lineWidth: 1.5))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

struct BookTile: View {
    let book: Book

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            CoverView(file: book.coverFile, title: book.displayTitle, color: book.coverColor)
                .shadow(color: .black.opacity(0.18), radius: 10, y: 5)
                .overlay(alignment: .topTrailing) { if book.isEbookOnly { EbookBadge().padding(8) } }
                .overlay(alignment: .bottomTrailing) {
                    if book.status == Book.statusFinished {
                        Image(systemName: "checkmark").font(.caption.weight(.bold))
                            .frame(width: 26, height: 26).background(.white, in: Circle()).foregroundStyle(.black).padding(8)
                    }
                }
            if book.status == Book.statusInProgress {
                ProgressLine(value: book.progress, tint: .accentColor).padding(.top, 4)
            } else {
                Color.clear.frame(height: 3).padding(.top, 4)
            }
            Text(book.displayTitle).font(.subheadline.weight(.semibold)).lineLimit(1)
            Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        let who = book.author.isEmpty ? (book.isEbookOnly ? "Ebook" : Fmt.duration(book.durationMs)) : book.author
        switch book.status {
        case Book.statusFinished: return "\(who) · Finished"
        case Book.statusInProgress: return "\(who) · \(Int(book.progress * 100))%\(book.isEbookOnly ? " read" : "")"
        default: return "\(who) · New"
        }
    }
}

/// Long-press a book: the quick actions.
struct BookMenu: ViewModifier {
    @Environment(AppModel.self) private var app
    let book: Book

    func body(content: Content) -> some View {
        content.contextMenu {
            if book.isEbookOnly {
                Button { app.reading = ReadRoute(id: book.id) } label: {
                    Label(book.status == Book.statusInProgress ? "Continue reading" : "Read", systemImage: "book.fill")
                }
            } else {
                Button { app.player.playBook(book.id) } label: {
                    Label(book.status == Book.statusInProgress ? "Resume" : "Play", systemImage: "play.fill")
                }
                if book.hasEbook {
                    Button { app.reading = ReadRoute(id: book.id) } label: { Label("Read", systemImage: "book") }
                }
            }
            if !book.isPlayable {
            } else if app.settings.upNext.contains(book.id) {
                Button { app.settings.upNext.removeAll { $0 == book.id } } label: { Label("Remove from Up Next", systemImage: "text.badge.minus") }
            } else {
                Button { app.settings.upNext.append(book.id) } label: { Label("Add to Up Next", systemImage: "text.line.last.and.arrowtriangle.forward") }
            }
            if book.status == Book.statusFinished {
                Button { app.library.resetProgress(book.id) } label: { Label("Mark as not finished", systemImage: "arrow.uturn.backward") }
            } else {
                Button { app.library.markFinished(book.id) } label: { Label("Mark as finished", systemImage: "checkmark.circle") }
            }
            Button { app.library.resetProgress(book.id) } label: { Label("Start over", systemImage: "backward.end") }
            if app.library.isManualMerge(book) {
                Button { Task { await app.library.split(book.id) } } label: { Label("Split into its parts", systemImage: "square.split.2x1") }
            }
            Menu {
                ForEach(app.library.shelves()) { s in
                    Button(s.name) {
                        if !s.books.contains(book.id) { s.books.append(book.id) }
                        app.library.changed()
                    }
                }
                Button("New shelf…") { app.newShelfFor = book.id }
            } label: { Label("Add to shelf", systemImage: "books.vertical") }
        }
    }
}

extension View {
    func bookMenu(_ book: Book) -> some View { modifier(BookMenu(book: book)) }
}

/// The "Ebook" mark on the cover of a book that's only an ebook.
struct EbookBadge: View {
    var body: some View {
        Label("Ebook", systemImage: "book.pages")
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(.black.opacity(0.62), in: Capsule())
            .foregroundStyle(.white)
    }
}
