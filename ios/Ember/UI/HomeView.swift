import SwiftUI
import SwiftData

struct HomeView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Query(sort: [SortDescriptor(\Book.lastPlayedAt, order: .reverse)]) private var books: [Book]
    @Query private var days: [DayListening]

    var body: some View {
        let s = app.library.stats()
        let _ = days.count
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 6) {
                    Image(systemName: "flame.fill").font(.system(size: 28)).foregroundStyle(Theme.ember)
                    Text("Ember").font(.system(size: 34, weight: .bold))
                }
                .accessibilityAddTraits(.isHeader)

                // Only while something downloads.
                DownloadingBar()

                if let b = continueBook {
                    ContinueCard(book: b)
                } else {
                    EmptyHome()
                }

                if let mark = SleepMarks.get(), mark.awakeMs >= 0, player.loaded?.id == mark.bookID, !player.isPlaying {
                    FellAsleepCard(mark: mark)
                }

                GoalCard(todayMs: s.todayMs, goalMin: app.settings.dailyGoalMin, streak: s.streak)

                // After you finish a book in a series: the next one, ready to start.
                let nextUp = Collections.nextUp(books)
                if !nextUp.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Next in your series").font(.title3.weight(.bold))
                        ForEach(nextUp.prefix(3)) { NextInSeriesCard(book: $0) }
                    }
                }

                // Ebooks you're partway through (including audiobooks whose ebook you've opened).
                let reading = books.filter { $0.lastReadAt > 0 && !($0.isEbookOnly && $0.status == Book.statusFinished) && $0.readFraction < 0.995 }
                    .sorted { $0.lastReadAt > $1.lastReadAt }.prefix(10)
                if !reading.isEmpty {
                    BookRow(title: "Keep reading", books: Array(reading), numbered: false, reading: true)
                }

                let upNext = app.settings.upNext.compactMap { id in books.first { $0.id == id && $0.isPlayable } }
                if !upNext.isEmpty {
                    BookRow(title: "Up Next", books: upNext, numbered: true)
                }
                let recent = books.filter { !$0.isExternal }.sorted { $0.addedAt > $1.addedAt }.prefix(10)
                if !recent.isEmpty {
                    BookRow(title: "Recently Added", books: Array(recent), numbered: false)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { ProfileButton() } }
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: BookRoute.self) { BookView(bookID: $0.id) }
        .navigationDestination(for: CollectionRoute.self) { CollectionView(route: $0) }
        .navigationDestination(item: Binding(get: { app.selectedTab == .home ? app.openBook : nil }, set: { app.openBook = $0 })) { BookView(bookID: $0.id) }
    }

    /// The top card. A book you've finished (or marked finished) leaves it, unless you start it again.
    private var continueBook: Book? {
        if let id = player.loaded?.id, let b = books.first(where: { $0.id == id }), player.isPlaying || b.status != Book.statusFinished { return b }
        return books.first { $0.status == Book.statusInProgress && $0.isPlayable }
    }
}

struct BookRoute: Hashable { var id: String }

private struct ContinueCard: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    let book: Book

    var body: some View {
        let playing = player.loaded?.id == book.id
        let pos = playing ? player.positionMs : book.positionMs
        let chapter = app.library.chapters(book.id).last { $0.startMs <= pos }
        // Time left at the listening speed, the same as the mini player and player.
        let speed = max(playing ? player.speed : book.speed, 0.5)
        let real = { (ms: Int64) -> Int64 in Int64(Double(max(ms, 0)) / speed) }
        HStack(alignment: .top, spacing: 16) {
            NavigationLink(value: BookRoute(id: book.id)) {
                CoverView(file: book.coverFile, title: book.displayTitle, color: book.coverColor)
                    .frame(width: 128, height: 128)
                    .shadow(color: .black.opacity(0.35), radius: 12, y: 6)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("CONTINUE LISTENING").font(.caption.weight(.semibold)).foregroundStyle(Theme.soft(book.coverColor))
                Text(book.displayTitle).font(.title3.weight(.semibold)).lineLimit(2).foregroundStyle(.white)
                if let chapter {
                    Text("\(chapter.title) · \(Fmt.duration(real(chapter.endMs - pos))) left")
                        .font(.subheadline).foregroundStyle(Theme.soft(book.coverColor)).lineLimit(1)
                }
                ProgressLine(value: book.durationMs > 0 ? Double(pos) / Double(book.durationMs) : 0, tint: .white)
                HStack {
                    Button {
                        if playing { player.toggle() } else { player.playBook(book.id) }
                    } label: {
                        Label(playing && player.isPlaying ? "Pause" : "Resume", systemImage: playing && player.isPlaying ? "pause.fill" : "play.fill")
                            .font(.subheadline.weight(.semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.white)
                    .foregroundStyle(Theme.deep(book.coverColor))
                    Spacer()
                    Text(app.settings.showPercent ? "\(book.durationMs > 0 ? Int(pos * 100 / book.durationMs) : 0)% complete" : "\(Fmt.duration(real(book.durationMs - pos))) left").font(.caption).foregroundStyle(Theme.soft(book.coverColor))
                }
            }
        }
        .padding(16)
        .background(Theme.deep(book.coverColor), in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
}

private struct EmptyHome: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Your audiobooks, all in one place").font(.title3.weight(.semibold))
            Text("Add a folder of audiobooks from the Files app (On My iPhone or iCloud Drive), or follow a podcast.")
                .font(.subheadline).foregroundStyle(.secondary)
            Button("Go to Books") { app.selectedTab = .books }.buttonStyle(.glassProminent)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
}

private struct FellAsleepCard: View {
    @Environment(Player.self) private var player
    let mark: SleepMarks.Mark

    var body: some View {
        HStack {
            Image(systemName: "moon.zzz.fill").font(.title2)
            VStack(alignment: .leading) {
                Text("Fell asleep?").font(.headline)
                Text("Last awake around \(Fmt.clock(mark.awakeMs))").font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
            Button("Go back") {
                player.seek(to: mark.awakeMs)
                SleepMarks.clear()
            }
            .buttonStyle(.glass)
        }
        .padding(14)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

struct GoalCard: View {
    let todayMs: Int64
    let goalMin: Int
    let streak: Int

    var body: some View {
        let mins = Int(todayMs / 60_000)
        let frac = goalMin > 0 ? min(Double(mins) / Double(goalMin), 1) : 0
        HStack(spacing: 14) {
            ZStack {
                Circle().stroke(.quaternary, lineWidth: 7)
                Circle().trim(from: 0, to: frac).stroke(Color.accentColor, style: StrokeStyle(lineWidth: 7, lineCap: .round)).rotationEffect(.degrees(-90))
                if frac >= 1 { Image(systemName: "checkmark").font(.headline.weight(.bold)).foregroundStyle(Color.accentColor) }
            }
            .frame(width: 52, height: 52)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(frac >= 1 ? "Goal met" : "\(mins) of \(goalMin) min today").font(.headline)
                Text(frac >= 1 ? "\(mins) minutes today" : "\(max(goalMin - mins, 0)) min to your goal").font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
            if streak > 0 {
                Label("\(streak) day\(streak == 1 ? "" : "s")", systemImage: "flame.fill")
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .background(.quaternary, in: Capsule())
            }
        }
        .padding(14)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

private struct BookRow: View {
    @Environment(AppModel.self) private var app
    let title: String
    let books: [Book]
    let numbered: Bool
    /// Keep reading: a tap opens the reader, and the line under shows how far you've read.
    var reading = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.title2.weight(.bold))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(Array(books.enumerated()), id: \.element.id) { i, b in
                        let tile = VStack(alignment: .leading, spacing: 6) {
                            CoverView(file: b.coverFile, title: b.displayTitle, color: b.coverColor, corner: 8)
                                .frame(width: 120, height: 120)
                                .overlay(alignment: .topLeading) {
                                    if numbered {
                                        Text("\(i + 1)").font(.caption.weight(.bold)).foregroundStyle(.white)
                                            .frame(width: 22, height: 22).background(.black.opacity(0.6), in: Circle()).padding(6)
                                    }
                                }
                                .overlay(alignment: .topTrailing) { if b.isEbookOnly { EbookBadge().padding(6) } }
                            if reading { ProgressLine(value: b.readFraction, tint: .accentColor) }
                            Text(b.displayTitle).font(.footnote.weight(.semibold)).lineLimit(1).foregroundStyle(.primary)
                            Text(reading ? "\(Int(b.readFraction * 100))% read" : (b.isEbookOnly ? "Ebook" : Fmt.duration(b.durationMs)))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        .frame(width: 120)
                        Group {
                            if reading {
                                Button { app.reading = ReadRoute(id: b.id) } label: { tile }
                            } else {
                                NavigationLink(value: BookRoute(id: b.id)) { tile }
                            }
                        }
                        .buttonStyle(.plain)
                        .bookMenu(b)
                    }
                }
            }
            .scrollClipDisabled()
        }
    }
}
