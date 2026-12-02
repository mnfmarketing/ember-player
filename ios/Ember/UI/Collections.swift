import SwiftUI
import SwiftData

/// A series, an author or a narrator: what Books › Series and Authors open.
struct CollectionRoute: Hashable {
    enum Kind: String { case series, author, narrator }
    var kind: Kind
    var name: String
}

enum Collections {
    /// A book's narrators one by one ("A, B & C" or "A and B" → A, B, C).
    static func narrators(_ b: Book) -> [String] {
        b.narrator
            .replacingOccurrences(of: " and ", with: ",")
            .split(whereSeparator: { ",&;/".contains($0) })
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
    }

    static func seriesKey(_ s: String) -> String { s.trimmingCharacters(in: .whitespaces).lowercased() }

    static func books(_ route: CollectionRoute, in all: [Book]) -> [Book] {
        switch route.kind {
        case .series:
            return all.filter { seriesKey($0.series) == seriesKey(route.name) }
                .sorted { ($0.seriesIndex ?? .greatestFiniteMagnitude, $0.title.lowercased()) < ($1.seriesIndex ?? .greatestFiniteMagnitude, $1.title.lowercased()) }
        case .author:
            return all.filter { $0.author == route.name }.sorted { ($0.series.lowercased(), $0.seriesIndex ?? 0) < ($1.series.lowercased(), $1.seriesIndex ?? 0) }
        case .narrator:
            return all.filter { narrators($0).contains { $0.caseInsensitiveCompare(route.name) == .orderedSame } }
                .sorted { ($0.author.lowercased(), $0.series.lowercased()) < ($1.author.lowercased(), $1.series.lowercased()) }
        }
    }

    /// The book to listen to now in a series: the one you're in, else the first after your last finished one.
    static func next(inSeries list: [Book]) -> Book? {
        if let cur = list.filter({ $0.status == Book.statusInProgress }).max(by: { $0.lastPlayedAt < $1.lastPlayedAt }) { return cur }
        let lastDone = list.lastIndex { $0.status == Book.statusFinished } ?? -1
        return list.dropFirst(lastDone + 1).first { $0.status == Book.statusNew } ?? list.first { $0.status == Book.statusNew }
    }

    /// For each series you've finished a book in and aren't in the middle of: the next one to start.
    static func nextUp(_ all: [Book]) -> [Book] {
        Dictionary(grouping: all.filter { !$0.series.trimmingCharacters(in: .whitespaces).isEmpty && !$0.isExternal }) { seriesKey($0.series) }
            .values
            .compactMap { g -> (Book, Int64)? in
                guard !g.contains(where: { $0.status == Book.statusInProgress }) else { return nil }
                let done = g.filter { $0.status == Book.statusFinished }
                guard !done.isEmpty else { return nil }
                let ordered = g.sorted { ($0.seriesIndex ?? .greatestFiniteMagnitude, $0.title.lowercased()) < ($1.seriesIndex ?? .greatestFiniteMagnitude, $1.title.lowercased()) }
                guard let n = next(inSeries: ordered) else { return nil }
                return (n, done.map(\.finishedAt).max() ?? 0)
            }
            .sorted { $0.1 > $1.1 }
            .map(\.0)
    }
}

/// A series as a stack of its covers, with how many books and how many you've finished.
struct SeriesStackTile: View {
    let name: String
    let books: [Book]

    var body: some View {
        let front = books.filter { $0.status == Book.statusInProgress }.max { $0.lastPlayedAt < $1.lastPlayedAt }
            ?? books.first { $0.status == Book.statusNew } ?? books[0]
        let behind = books.filter { $0.id != front.id }.prefix(2)
        let done = books.filter { $0.status == Book.statusFinished }.count
        VStack(alignment: .leading, spacing: 4) {
            ZStack {
                ForEach(Array(behind.enumerated().reversed()), id: \.offset) { i, b in
                    CoverView(file: b.coverFile, title: b.displayTitle, color: b.coverColor)
                        .opacity(i == 0 ? 0.75 : 0.45)
                        .offset(x: CGFloat(4 * (i + 1)), y: CGFloat(-4 * (i + 1)))
                }
                CoverView(file: front.coverFile, title: front.displayTitle, color: front.coverColor)
                    .shadow(color: .black.opacity(0.2), radius: 8, y: 4)
                    .overlay(alignment: .bottomTrailing) {
                        Label("\(books.count)", systemImage: "square.stack.fill")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(.black.opacity(0.7), in: Capsule())
                            .foregroundStyle(.white)
                            .padding(6)
                    }
            }
            .padding(.top, 8).padding(.trailing, 8)
            ProgressLine(value: books.isEmpty ? 0 : Double(done) / Double(books.count), tint: .accentColor).padding(.top, 4)
            Text(name).font(.subheadline.weight(.semibold)).lineLimit(1)
            Text("\(books.count) \(books.count == 1 ? "book" : "books") · \(done) finished").font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(name) series, \(books.count) books, \(done) finished")
    }
}

/// A card for the book to start next in a series: cover, "Up next · Book 2", and a play button.
struct NextInSeriesCard: View {
    @Environment(AppModel.self) private var app
    let book: Book

    var body: some View {
        HStack(spacing: 12) {
            CoverView(file: book.coverFile, title: book.displayTitle, color: book.coverColor, corner: 8)
                .frame(width: 72, height: 72)
            VStack(alignment: .leading, spacing: 2) {
                Text((book.status == Book.statusInProgress ? "Continue" : "Up next") + (book.seriesIndex.map { " · Book \(Fmt.seriesNumber($0))" } ?? ""))
                    .font(.caption.weight(.semibold)).foregroundStyle(Color.accentColor)
                Text(book.series).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                Text(book.displayTitle).font(.subheadline.weight(.semibold)).lineLimit(2)
            }
            Spacer(minLength: 4)
            Button {
                app.player.playBook(book.id)
                if UIDevice.current.userInterfaceIdiom == .phone { app.playerOpen = true }
            } label: {
                Label(book.status == Book.statusInProgress ? "Resume" : "Start next", systemImage: "play.fill").font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.glassProminent)
        }
        .padding(12)
        .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 18))
    }
}

/// A series, author or narrator page.
struct CollectionView: View {
    @Environment(AppModel.self) private var app
    @Query private var all: [Book]
    let route: CollectionRoute

    var body: some View {
        let list = Collections.books(route, in: all)
        let done = list.filter { $0.status == Book.statusFinished }.count
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(route.kind == .series ? "Series" : route.kind == .author ? "Author" : "Narrator")
                    .font(.subheadline).foregroundStyle(.secondary)
                Text("\(list.count) \(list.count == 1 ? "book" : "books") · \(done) finished").font(.subheadline).foregroundStyle(.secondary)
                if route.kind == .series {
                    ProgressLine(value: list.isEmpty ? 0 : Double(done) / Double(list.count), tint: .accentColor)
                    if let n = Collections.next(inSeries: list) { NextInSeriesCard(book: n) }
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 18) {
                    ForEach(list) { b in
                        NavigationLink(value: BookRoute(id: b.id)) { BookTile(book: b) }
                            .buttonStyle(.plain)
                            .bookMenu(b)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .navigationTitle(route.name)
    }
}
