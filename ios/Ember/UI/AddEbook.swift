import SwiftUI
import UniformTypeIdentifiers

/// Picking an ebook file: for a book (it becomes that book's ebook), or on its own, where Ember reads
/// its title and author and offers the audiobooks it looks like (the same as Android's Add an ebook).
struct EbookAdder: ViewModifier {
    @Environment(AppModel.self) private var app
    @Binding var isPresented: Bool
    /// Adding to this audiobook; nil: Add an ebook from the Books screen.
    var bookID: String?
    @State private var pick: Library.EbookPick?
    @State private var notEbook = false

    func body(content: Content) -> some View {
        content
            .fileImporter(isPresented: $isPresented, allowedContentTypes: [.item]) { result in
                guard case .success(let url) = result else { return }
                guard let p = app.library.inspectEbook(url) else { notEbook = true; return }
                if let bookID {
                    app.library.attachEbook(p, to: bookID)
                    app.player.notice = "Ebook added"
                } else {
                    pick = p
                }
            }
            .alert("That isn't an ebook Ember can open", isPresented: $notEbook) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Ember reads EPUB, Kindle (MOBI, AZW3), FictionBook, comics (CBZ), PDF, Word, Markdown, web pages and text files.")
            }
            .sheet(item: $pick, onDismiss: { if let p = pick { app.library.discard(p) } }) { p in
                AddEbookSheet(pick: p) { pick = nil }
            }
    }
}

extension View {
    func ebookAdder(isPresented: Binding<Bool>, bookID: String? = nil) -> some View {
        modifier(EbookAdder(isPresented: isPresented, bookID: bookID))
    }
}

/// What to do with an ebook you picked: the audiobook it goes with, or a book of its own.
struct AddEbookSheet: View {
    @Environment(AppModel.self) private var app
    let pick: Library.EbookPick
    var done: () -> Void
    @State private var choosing = false
    @State private var query = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 14) {
                        Group {
                            if let c = pick.info.cover, let img = UIImage(data: c) {
                                Image(uiImage: img).resizable().scaledToFill()
                            } else {
                                ZStack { Color.secondary.opacity(0.2); Image(systemName: "book.closed").font(.title2).foregroundStyle(.secondary) }
                            }
                        }
                        .frame(width: 56, height: 80)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(pick.title).font(.headline)
                            if !pick.author.isEmpty { Text(pick.author).font(.subheadline).foregroundStyle(.secondary) }
                            Text(EbookInfo.extOf(pick.name).uppercased()).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        }
                    }
                }
                if choosing {
                    Section("Attach to an audiobook") {
                        ForEach(app.library.audiobooksMatching(query)) { b in row(b) }
                    }
                } else if !pick.matches.isEmpty {
                    Section {
                        ForEach(pick.matches) { b in row(b) }
                    } header: {
                        Text(pick.matches.count == 1 ? "This looks like the ebook of" : "This looks like the ebook of one of these")
                    }
                    Section {
                        Button { addAlone() } label: { Label("Keep it as its own book", systemImage: "book") }
                        Button { choosing = true } label: { Label("Choose another audiobook…", systemImage: "magnifyingglass") }
                    }
                } else {
                    Section {
                        Button { addAlone() } label: { Label("Add as its own book", systemImage: "plus.circle.fill") }.font(.headline)
                        Button { choosing = true } label: { Label("Attach to an audiobook…", systemImage: "headphones") }
                    } footer: {
                        Text("No audiobook in your library looks like this one.")
                    }
                }
            }
            .searchable(text: $query, isPresented: $choosing, prompt: "Search your audiobooks")
            .navigationTitle("Add an ebook")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { done() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ b: Book) -> some View {
        Button {
            app.library.attachEbook(pick, to: b.id)
            app.player.notice = "Ebook added to \(b.displayTitle)"
            done()
        } label: {
            HStack(spacing: 12) {
                CoverView(file: b.coverFile, title: b.displayTitle, color: b.coverColor, corner: 6).frame(width: 44, height: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(b.displayTitle).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    Text(b.hasEbook ? "\(b.author.isEmpty ? "" : b.author + " · ")Has an ebook: this replaces it" : b.author)
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func addAlone() {
        if let id = app.library.addEbookAlone(pick) {
            app.player.notice = "Added to your books"
            app.openBook = BookRoute(id: id)
        }
        done()
    }
}
