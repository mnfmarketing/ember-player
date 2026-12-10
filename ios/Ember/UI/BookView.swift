import SwiftUI
import SwiftData

/// A book's page: cover-tinted, with Resume, the listening log and bookmarks, and its chapters.
struct BookView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    let bookID: String
    @Query private var found: [Book]
    @State private var showLog = false
    @State private var showMarks = false
    @State private var showSound = false
    @State private var showClips = false
    @State private var confirmRemove = false
    @State private var editing = false
    @State private var editingChapters = false
    @State private var readingPDF = false
    @State private var merging = false
    @State private var confirmSplit = false
    @State private var lookupChapters = false
    @State private var chaptersOpen = true
    @State private var detailsOpen = false
    @State private var finishOpen = false
    @State private var moreText = false
    @State private var addingEbook = false
    @State private var notesOpen = true

    init(bookID: String) {
        self.bookID = bookID
        _found = Query(filter: #Predicate<Book> { $0.id == bookID })
    }

    var body: some View {
        if let b = found.first {
            content(b)
        } else {
            ContentUnavailableView("Book not found", systemImage: "book.closed")
        }
    }

    @ViewBuilder
    private func content(_ b: Book) -> some View {
        let deep = Theme.deep(b.coverColor)
        let soft = Theme.soft(b.coverColor)
        let playing = player.loaded?.id == b.id
        let pos = playing ? player.positionMs : b.positionMs
        let chapters = app.library.chapters(b.id)
        let current = chapters.lastIndex { $0.startMs <= pos } ?? 0
        ScrollView {
            VStack(spacing: 14) {
                CoverView(file: b.coverFile, title: b.displayTitle, color: b.coverColor, corner: 12)
                    .frame(width: 200, height: 200)
                    .shadow(color: .black.opacity(0.5), radius: 20, y: 10)
                    .padding(.top, 8)
                VStack(spacing: 4) {
                    Text(b.title).font(.title2.weight(.bold)).multilineTextAlignment(.center)
                    if !b.author.isEmpty {
                        NavigationLink(value: CollectionRoute(kind: .author, name: b.author)) { Text(b.author).font(.body.weight(.medium)).foregroundStyle(soft) }
                            .buttonStyle(.plain)
                    }
                    // Tap a narrator for everything they've read.
                    if let first = Collections.narrators(b).first {
                        NavigationLink(value: CollectionRoute(kind: .narrator, name: first)) {
                            Text("Read by \(b.narrator)").font(.subheadline).foregroundStyle(soft.opacity(0.85)).multilineTextAlignment(.center)
                        }
                        .buttonStyle(.plain)
                    }
                    if !b.series.isEmpty {
                        NavigationLink(value: CollectionRoute(kind: .series, name: b.series.trimmingCharacters(in: .whitespaces))) {
                            Text(b.series + (b.seriesIndex.map { " · Book \(Fmt.seriesNumber($0))" } ?? ""))
                                .font(.subheadline.weight(.medium))
                                .padding(.horizontal, 12).padding(.vertical, 4)
                                .background(.white.opacity(0.14), in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                    }
                }
                .foregroundStyle(.white)

                if b.isExternal {
                    ExternalControls(book: b, deep: deep)
                } else if b.isEbookOnly {
                    // A book that's only an ebook: read it.
                    Button { app.reading = ReadRoute(id: b.id) } label: {
                        Label(b.status == Book.statusFinished ? "Read again" : (b.lastReadAt > 0 ? "Continue reading" : "Read"), systemImage: "book.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.white)
                    .foregroundStyle(deep)
                    VStack(spacing: 6) {
                        ProgressLine(value: b.status == Book.statusFinished ? 1 : b.readFraction, tint: .white)
                        HStack {
                            Text(b.status == Book.statusFinished ? "Finished" : b.lastReadAt > 0 ? "\(Int(b.readFraction * 100))% read" : "Not started")
                            Spacer()
                            Text(app.library.ebookExt(b).uppercased())
                        }
                        .font(.caption).foregroundStyle(soft)
                    }
                } else {
                HStack(spacing: 10) {
                    Button {
                        let was = playing && player.isPlaying
                        if playing { player.toggle() } else { player.playBook(b.id) }
                        if !was { app.playerOpen = true }
                    } label: {
                        Label(resumeLabel(b, playing: playing, chapter: chapters.indices.contains(current) ? chapters[current].title : nil),
                              systemImage: playing && player.isPlaying ? "pause.fill" : "play.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.white)
                    .foregroundStyle(deep)
                    .disabled(b.isExternal)
                    Button {
                        if app.settings.upNext.contains(b.id) { app.settings.upNext.removeAll { $0 == b.id } } else { app.settings.upNext.append(b.id) }
                    } label: {
                        Image(systemName: app.settings.upNext.contains(b.id) ? "checkmark" : "text.line.last.and.arrowtriangle.forward")
                            .font(.headline).frame(width: 34, height: 34)
                    }
                    .buttonStyle(.glass)
                    .accessibilityLabel(app.settings.upNext.contains(b.id) ? "In Up Next" : "Add to Up Next")
                }
                }

                if b.isPlayable {
                    // How far along, and the chapter you're in.
                    VStack(spacing: 6) {
                        ProgressLine(value: b.durationMs > 0 ? Double(pos) / Double(b.durationMs) : 0, tint: .white)
                        HStack {
                            Text(b.status == Book.statusFinished ? "Finished" : b.status == Book.statusNew && !playing ? "Not started" : "\(b.durationMs > 0 ? Int(pos * 100 / b.durationMs) : 0)%")
                            Spacer()
                            Text(b.status == Book.statusInProgress || playing ? "\(Fmt.duration(max(b.durationMs - pos, 0))) left of \(Fmt.duration(b.durationMs))" : Fmt.duration(b.durationMs))
                        }
                        .font(.caption).foregroundStyle(soft)
                        if chapters.count > 1, b.status == Book.statusInProgress || playing, chapters.indices.contains(current) {
                            Button { chaptersOpen = true } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "list.bullet")
                                    Text(chapters[current].title).font(.subheadline.weight(.semibold)).lineLimit(1)
                                    Text("· \(current + 1) of \(chapters.count)").font(.caption).foregroundStyle(soft)
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(soft)
                                }
                                .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                            .padding(.top, 4)
                        }
                    }
                }

                // Four quick ones, like the player's bottom row.
                if !b.isEbookOnly {
                HStack(spacing: 0) {
                    if b.hasEbook {
                        QuickAction(title: "Read", icon: "book") { app.reading = ReadRoute(id: b.id) }
                    } else if b.isPlayable {
                        QuickAction(title: "Add ebook", icon: "book.badge.plus") { addingEbook = true }
                    }
                    QuickAction(title: "Listening log", icon: "clock.arrow.circlepath") { showLog = true }
                    if b.pdf != nil { QuickAction(title: "PDF", icon: "doc.richtext") { readingPDF = true } }
                    QuickAction(title: "Bookmarks", icon: "bookmark") { showMarks = true }
                    if !b.isExternal { QuickAction(title: "Clips", icon: "scissors") { showClips = true } }
                }
                .foregroundStyle(.white)
                .padding(.vertical, 6)
                .overlay(alignment: .top) { Divider().overlay(.white.opacity(0.2)) }
                .overlay(alignment: .bottom) { Divider().overlay(.white.opacity(0.2)) }
                }

                HStack {
                    Text("Your rating").font(.subheadline).foregroundStyle(soft)
                    Spacer()
                    HStack(spacing: 4) {
                        ForEach(1...5, id: \.self) { n in
                            Image(systemName: n <= b.rating ? "star.fill" : "star")
                                .foregroundStyle(n <= b.rating ? Color(hex: 0xF3D9A4) : .white.opacity(0.4))
                                .onTapGesture {
                                    b.rating = b.rating == n ? 0 : n
                                    app.library.changed()
                                }
                        }
                    }
                    .accessibilityElement()
                    .accessibilityLabel("Rating \(b.rating) of 5")
                    .accessibilityAdjustableAction { dir in
                        b.rating = dir == .increment ? min(b.rating + 1, 5) : max(b.rating - 1, 0)
                        app.library.changed()
                    }
                }

                if let saved = app.library.isDownloaded(b.id) {
                    DriveRow(bookID: b.id, saved: saved, soft: soft)
                }

                if !b.desc.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(b.desc).font(.subheadline).foregroundStyle(soft).lineLimit(moreText ? nil : 4)
                        if !moreText, b.desc.count > 220 { Button("More") { moreText = true }.font(.subheadline.weight(.semibold)).foregroundStyle(.white) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                // Your highlights and bookmarks in the ebook: tap one to open the reader there.
                let notes = app.library.ebookNotes(b.id)
                if !notes.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SectionToggle(title: "Highlights & notes", extra: "\(notes.count)", open: $notesOpen)
                        if notesOpen {
                            VStack(spacing: 0) {
                                ForEach(Array(notes.enumerated()), id: \.element.createdAt) { i, n in
                                    Button { app.reading = ReadRoute(id: b.id, at: n.cfi) } label: {
                                        HStack(alignment: .top, spacing: 10) {
                                            RoundedRectangle(cornerRadius: 2).fill(EbookNoteColors.color(n)).frame(width: 4)
                                            VStack(alignment: .leading, spacing: 3) {
                                                Text(n.kind == "bookmark" ? "Bookmark" + (n.chapter.isEmpty ? "" : " · \(n.chapter)") : "“\(n.text)”")
                                                    .font(.subheadline).lineLimit(4).multilineTextAlignment(.leading)
                                                if !n.note.isEmpty { Text(n.note).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
                                                Text((n.chapter.isEmpty || n.kind == "bookmark" ? "" : n.chapter + " · ") + "\(Int(n.fraction * 100))%")
                                                    .font(.caption2).foregroundStyle(.secondary)
                                            }
                                            Spacer(minLength: 0)
                                        }
                                        .padding(.horizontal, 16).padding(.vertical, 12)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    if i < notes.count - 1 { Divider().padding(.leading, 30) }
                                }
                            }
                            .background(Color(.secondarySystemBackground).opacity(0.92), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        }
                    }
                }

                if !chapters.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SectionToggle(title: "Chapters", extra: "\(chapters.count)", open: $chaptersOpen)
                        if chaptersOpen {
                        VStack(spacing: 0) {
                            ForEach(Array(chapters.enumerated()), id: \.offset) { i, c in
                                Button {
                                    if playing { player.goTo(chapter: i) } else {
                                        app.library.setProgress(b.id, positionMs: c.startMs)
                                        player.playBook(b.id)
                                    }
                                } label: {
                                    HStack(spacing: 12) {
                                        Group {
                                            if i == current && b.status != Book.statusFinished && (playing || b.positionMs > 0) {
                                                Image(systemName: "waveform").foregroundStyle(Color.accentColor)
                                            } else if c.endMs <= pos || b.status == Book.statusFinished {
                                                Image(systemName: "checkmark").foregroundStyle(.secondary)
                                            } else {
                                                Text("\(i + 1)").foregroundStyle(.secondary)
                                            }
                                        }
                                        .frame(width: 22)
                                        Text(c.title).lineLimit(1).foregroundStyle(i == current ? .primary : (c.endMs <= pos ? .secondary : .primary))
                                        Spacer()
                                        Text(Fmt.clock(c.endMs - c.startMs)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                                    }
                                    .padding(.horizontal, 16).frame(minHeight: 50)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                if i < chapters.count - 1 { Divider().padding(.leading, 50) }
                            }
                        }
                        .background(Color(.secondarySystemBackground).opacity(0.92), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        }
                    }
                }

                SectionToggle(title: "Details", extra: nil, open: $detailsOpen)
                if detailsOpen {
                    let listened = app.library.listenedMs(b.id, playingHere: playing && player.isPlaying)
                    VStack(spacing: 8) {
                        if b.isEbookOnly {
                            Detail(label: "Format", value: app.library.ebookExt(b).uppercased())
                        } else if !b.isExternal {
                            Detail(label: "Length", value: Fmt.duration(b.durationMs))
                            if listened >= 60_000 { Detail(label: "Time listened", value: Fmt.duration(listened)) }
                        }
                        Detail(label: "Added", value: b.addedAt.formatted(date: .abbreviated, time: .omitted))
                        if b.finishedAt > 0 { Detail(label: "Finished", value: Date(timeIntervalSince1970: Double(b.finishedAt) / 1000).formatted(date: .abbreviated, time: .omitted)) }
                        Detail(label: "Source", value: b.isExternal ? ExternalApp.from(b.externalApp).label : b.source == Book.sourceDrive ? "Google Drive" : "On this \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone")")
                    }
                    .foregroundStyle(.white)
                }

                SectionToggle(title: "When you finish", extra: "StoryGraph · Goodreads", open: $finishOpen)
                if finishOpen {
                    HStack(spacing: 10) {
                        Link(destination: ReadingSites.storyGraph(b)) { Label("StoryGraph", systemImage: "arrow.up.right") }.buttonStyle(.glass)
                        Link(destination: ReadingSites.goodreads(b)) { Label("Goodreads", systemImage: "arrow.up.right") }.buttonStyle(.glass)
                        Spacer()
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 30)
        }
        .background(LinearGradient(colors: [deep.opacity(1), deep.opacity(0.85), .black], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .toolbarBackground(.hidden, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if b.status == Book.statusFinished {
                        Button { app.library.resetProgress(b.id) } label: { Label("Mark as not finished", systemImage: "arrow.uturn.backward") }
                    } else {
                        Button { app.library.markFinished(b.id) } label: { Label("Mark as finished", systemImage: "checkmark.circle") }
                    }
                    Button { app.library.resetProgress(b.id) } label: { Label("Start over", systemImage: "backward.end") }
                    Divider()
                    Button { editing = true } label: { Label("Edit details", systemImage: "pencil") }
                    if b.isPlayable {
                        Button { addingEbook = true } label: { Label(b.hasEbook ? "Change the ebook" : "Add the ebook", systemImage: "book.badge.plus") }
                        if b.hasEbook {
                            Button { app.library.removeEbook(b.id) } label: { Label("Remove the ebook", systemImage: "book.closed") }
                        }
                    }
                    if b.isPlayable {
                        Button { editingChapters = true } label: { Label("Edit chapters", systemImage: "list.number") }
                        Button { lookupChapters = true } label: { Label("Get chapter names", systemImage: "text.magnifyingglass") }
                        Button { showSound = true } label: { Label("Sound", systemImage: "slider.horizontal.3") }
                        if app.library.isManualMerge(b) {
                            Button { confirmSplit = true } label: { Label("Split into its parts", systemImage: "square.split.2x1") }
                        } else if app.library.mergeCandidates(b).count > 1 {
                            Button { merging = true } label: { Label("Merge with other books…", systemImage: "square.stack.3d.down.right") }
                        }
                    }
                    if let url = NotesExport.file(app.library, bookID: b.id) {
                        ShareLink(item: url) { Label("Export notes", systemImage: "square.and.arrow.up") }
                    }
                    Divider()
                    Button(role: .destructive) { confirmRemove = true } label: { Label("Remove from Ember", systemImage: "trash") }
                } label: { Image(systemName: "ellipsis") }
                .accessibilityLabel("More")
            }
        }
        .environment(\.colorScheme, .dark)
        .sheet(isPresented: $showLog) { ListenLogView(bookID: b.id, title: b.displayTitle) }
        .sheet(isPresented: $showMarks) { BookmarksView(bookID: b.id) }
        .sheet(isPresented: $showSound) { BookSoundView(book: b).presentationDetents([.medium, .large]) }
        .sheet(isPresented: $showClips) {
            NavigationStack {
                ClipsView(mediaID: b.id).toolbar { ToolbarItem(placement: .topBarLeading) { Button("Done") { showClips = false } } }
            }
        }
        .navigationDestination(isPresented: $editing) { EditBookView(bookID: b.id).environment(\.colorScheme, scheme) }
        .navigationDestination(isPresented: $editingChapters) { ChapterEditorView(bookID: b.id).environment(\.colorScheme, scheme) }
        .navigationDestination(isPresented: $lookupChapters) { ChapterEditorView(bookID: b.id, startLookup: true).environment(\.colorScheme, scheme) }
        .navigationDestination(isPresented: $readingPDF) { PDFScreen(bookID: b.id).environment(\.colorScheme, scheme) }
        .sheet(isPresented: $merging) { MergeSheet(bookID: b.id).environment(\.colorScheme, scheme) }
        .ebookAdder(isPresented: $addingEbook, bookID: b.id)
        .confirmationDialog("Split this book into its parts?", isPresented: $confirmSplit, titleVisibility: .visible) {
            Button("Split") { Task { await app.library.split(b.id); dismiss() } }
        } message: {
            Text("Each part becomes a book again, with its share of your place, bookmarks and clips.")
        }
        .confirmationDialog("Remove this book from Ember?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                app.library.deleteBook(b.id)
                dismiss()
            }
        } message: {
            Text("Its files stay in your folder. Rescanning the folder brings it back.")
        }
    }

    private func resumeLabel(_ b: Book, playing: Bool, chapter: String?) -> String {
        if playing && player.isPlaying { return "Pause" }
        if b.status == Book.statusFinished { return "Listen again" }
        if b.positionMs > 0 || playing { return "Resume" + (chapter.map { " · \($0)" } ?? "") }
        return "Play"
    }
}

struct Pill: View {
    let title: String
    let icon: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.subheadline.weight(.medium)).lineLimit(1).fixedSize().padding(.horizontal, 4)
        }
        .buttonStyle(.glass)
        .controlSize(.small)
    }
}

private struct Fact: View {
    let label: String
    let value: String
    let soft: Color

    var body: some View {
        VStack(spacing: 2) {
            Text(label).font(.caption).foregroundStyle(soft)
            Text(value).font(.headline)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// A book's own skips: repeated intros and outros at the start and end of each file.
struct BookSoundView: View {
    @Environment(AppModel.self) private var app
    @Bindable var book: Book

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Its own sound", isOn: fx($book.customEffects))
                    if book.customEffects {
                        Toggle("Trim silence", isOn: fx($book.trimSilence))
                        Toggle("Voice boost", isOn: fx($book.voiceBoost))
                    }
                } footer: {
                    Text(book.customEffects ? "This book uses these instead of your Sound settings. The equalizer stays as you set it." :
                         "Off: this book follows your Sound settings (trim silence \(app.settings.trimSilence ? "on" : "off"), voice boost \(app.settings.voiceBoost ? "on" : "off")).")
                }
                Section {
                    Picker("Skip at the start of each file", selection: $book.skipIntroSec) {
                        ForEach([0, 3, 5, 10, 15, 30], id: \.self) { Text($0 == 0 ? "Off" : "\($0) s").tag($0) }
                    }
                    Picker("Skip at the end of each file", selection: $book.skipOutroSec) {
                        ForEach([0, 3, 5, 10, 15], id: \.self) { Text($0 == 0 ? "Off" : "\($0) s").tag($0) }
                    }
                } header: {
                    Text("Just for this book")
                } footer: {
                    Text("For books that repeat the same few seconds at every file. Scrubbing or picking a chapter still goes exactly where you choose.")
                }
            }
            .navigationTitle("Sound")
            .navigationBarTitleDisplayMode(.inline)
            .onDisappear { app.library.changed() }
        }
    }

    private func fx(_ b: Binding<Bool>) -> Binding<Bool> {
        Binding(get: { b.wrappedValue }, set: {
            b.wrappedValue = $0
            app.library.changed()
            app.player.soundChanged()
        })
    }
}

/// Drive books: stream by default, or save on this device for listening offline.
private struct DriveRow: View {
    @Environment(AppModel.self) private var app
    let bookID: String
    let saved: Bool
    let soft: Color

    var body: some View {
        let _ = app.library.version
        HStack(spacing: 12) {
            Image(systemName: saved ? "checkmark.icloud.fill" : "icloud").font(.title3)
            VStack(alignment: .leading, spacing: 2) {
                if let p = app.library.saving[bookID] {
                    Text("Downloading… \(p.0) of \(p.1)").font(.subheadline.weight(.semibold))
                    ProgressView(value: Double(p.0), total: Double(max(p.1, 1))).tint(.white)
                } else {
                    Text(saved ? "Downloaded" : "Streams from Google Drive").font(.subheadline.weight(.semibold))
                    Text(saved ? "Plays without a connection." : "Download it to listen offline.").font(.caption).foregroundStyle(soft)
                }
            }
            Spacer()
            if app.library.saving[bookID] == nil {
                if saved {
                    Button("Remove", role: .destructive) { app.library.removeDownload(bookID) }.buttonStyle(.glass)
                } else {
                    Button("Download") { Task { await app.library.download(bookID) } }.buttonStyle(.glass)
                }
            }
        }
        .foregroundStyle(.white)
        .padding(14)
        .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// A heading that opens and closes what's under it (the book page's Chapters, Details, When you finish).
private struct SectionToggle: View {
    let title: String
    let extra: String?
    @Binding var open: Bool

    var body: some View {
        Button { withAnimation(.snappy) { open.toggle() } } label: {
            HStack {
                Text(title).font(.title3.weight(.bold))
                if let extra { Text(extra).font(.subheadline).foregroundStyle(.white.opacity(0.6)).lineLimit(1) }
                Spacer()
                Image(systemName: "chevron.down").rotationEffect(.degrees(open ? 180 : 0)).foregroundStyle(.white.opacity(0.7))
            }
            .foregroundStyle(.white)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(title), \(open ? "open" : "closed")")
    }
}

/// An icon with a label under it.
private struct QuickAction: View {
    let title: String
    let icon: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.title3).frame(height: 26)
                Text(title).font(.caption).opacity(0.8).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct Detail: View {
    let label: String
    let value: String

    var body: some View {
        HStack {
            Text(label).foregroundStyle(.white.opacity(0.65))
            Spacer()
            Text(value)
        }
        .font(.subheadline)
    }
}

/// The reader's highlight colors, for lists of your notes.
enum EbookNoteColors {
    static func color(_ n: EbookNote) -> Color {
        switch n.kind == "bookmark" ? "bookmark" : n.color {
        case "green": return Color(hex: 0x7CD17C)
        case "blue": return Color(hex: 0x6FB4F0)
        case "pink": return Color(hex: 0xF08AB4)
        case "underline": return Color(hex: 0xE87A2E)
        case "bookmark": return .secondary
        default: return Color(hex: 0xF5D34A)
        }
    }
}
