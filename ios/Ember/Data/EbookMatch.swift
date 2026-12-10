import Foundation

/// Does an ebook go with an audiobook? Compares titles the way people write them differently
/// ("The Lantern Thief: A Novel (Unabridged)" and "Lantern Thief"), with the author's last name as a
/// tiebreaker. Scores: 3 same title, 2 one title contains the other, 1 most words shared; +1 same author.
/// (The same as Android's and the web version's EbookMatch.)
enum EbookMatch {

    private static func plain(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
    }

    /// A title cut down to what matters: no accents, case, punctuation, "(Unabridged)", subtitle or leading "The".
    static func title(_ s: String) -> String {
        var main = plain(s).replacingOccurrences(of: "\\s*[\\(\\[][^\\)\\]]*[\\)\\]]", with: "", options: .regularExpression)
        if let r = main.range(of: ":") { main = String(main[..<r.lowerBound]) }
        if let r = main.range(of: " - ") { main = String(main[..<r.lowerBound]) }
        let words = main.lowercased().replacingOccurrences(of: "[^\\p{L}\\p{N}]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        return words.replacingOccurrences(of: "^(the|a|an)\\s+", with: "", options: .regularExpression)
    }

    static func lastName(_ author: String) -> String {
        let first = author.split(whereSeparator: { ",&;".contains($0) }).first.map(String.init) ?? ""
        let words = plain(first).lowercased().replacingOccurrences(of: "[^\\p{L}\\p{N} ]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces).split(whereSeparator: \.isWhitespace)
        return words.last.map(String.init) ?? ""
    }

    static func score(ebookTitle: String, ebookAuthor: String, bookTitle: String, bookAuthor: String) -> Int {
        guard !ebookTitle.isEmpty, !bookTitle.isEmpty else { return 0 }
        var s: Int
        if ebookTitle == bookTitle {
            s = 3
        } else if (ebookTitle.count >= 4 && bookTitle.contains(ebookTitle)) || (bookTitle.count >= 4 && ebookTitle.contains(bookTitle)) {
            s = 2
        } else {
            let a = Set(ebookTitle.split(separator: " ").filter { $0.count > 2 })
            let b = Set(bookTitle.split(separator: " ").filter { $0.count > 2 })
            s = !a.isEmpty && !b.isEmpty && a.intersection(b).count * 3 >= max(a.count, b.count) * 2 ? 1 : 0
        }
        if s > 0, !ebookAuthor.isEmpty, ebookAuthor == bookAuthor { s += 1 }
        return s
    }
}
