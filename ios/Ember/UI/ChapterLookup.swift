import SwiftUI

/// Real chapter names from the audiobook catalog: pick your edition, see the list, then put it
/// into the chapter editor (names and times, or just names on your own times).
struct ChapterLookupSheet: View {
    @Environment(\.dismiss) private var dismiss
    let book: Book
    let current: [(startMs: Int64, title: String)]
    let onApply: ([(startMs: Int64, title: String)]) -> Void

    @State private var matches: [BookInfo.Match]?
    @State private var picked: BookInfo.Match?
    @State private var fit: BookInfo.Fit?
    @State private var loading = true
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let problem { Section { Text(problem).foregroundStyle(.red) } }
                if loading {
                    HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                } else if let f = fit {
                    Section {
                        ForEach(Array(f.chapters.enumerated()), id: \.offset) { i, c in
                            HStack {
                                Text("\(i + 1)").font(.caption).foregroundStyle(.tertiary).frame(width: 28, alignment: .leading)
                                Text(c.title).lineLimit(1)
                                Spacer()
                                Text(Fmt.clock(c.startMs)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text(picked?.title ?? "")
                    } footer: {
                        Text(f.exact
                            ? "\(f.chapters.count) chapters. The length matches yours, so the times should line up."
                            : "\(f.chapters.count) chapters. This edition's length differs from yours, so the times are stretched to fit and may be a little off.")
                    }
                    Section {
                        Button("Use these names and times") { onApply(f.chapters); dismiss() }
                        if let names = f.namesOnly {
                            Button("Use the names on my chapter times") { onApply(names); dismiss() }
                        }
                        Button("Pick another edition") { fit = nil; picked = nil }
                    }
                } else {
                    Section {
                        ForEach(matches ?? []) { m in
                            let close = book.durationMs > 0 && m.lengthMs > 0 && abs(m.lengthMs - book.durationMs) <= max(120_000, book.durationMs / 100)
                            Button { choose(m) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.title).font(.headline).foregroundStyle(.primary).lineLimit(2)
                                    Text([m.authors, m.narrators.isEmpty ? "" : "read by \(m.narrators)", m.year].filter { !$0.isEmpty }.joined(separator: " · "))
                                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    if m.lengthMs > 0 {
                                        Text(Fmt.duration(m.lengthMs) + (close ? " · same length as yours" : ""))
                                            .font(.caption).foregroundStyle(close ? Color.accentColor : .secondary)
                                    }
                                }
                            }
                        }
                    } footer: {
                        Text("Pick the edition you have. Its length should be close to yours (\(Fmt.duration(book.durationMs))).")
                    }
                }
            }
            .navigationTitle("Get chapter names")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task {
                var found = await BookInfo.search(title: book.title, author: book.author)
                if found.isEmpty { found = await BookInfo.search(title: book.title, author: "") }
                matches = found
                loading = false
                if found.isEmpty { problem = "No match in the catalog. Check the title and author in Edit details, then try again." }
            }
        }
    }

    private func choose(_ m: BookInfo.Match) {
        picked = m
        loading = true
        problem = nil
        Task {
            let cat = await BookInfo.chapters(asin: m.asin)
            loading = false
            if let cat {
                fit = BookInfo.fit(cat, bookLengthMs: book.durationMs, current: current)
            } else {
                problem = "The catalog has no chapter list for this edition. Try another one."
                picked = nil
            }
        }
    }
}
