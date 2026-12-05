package app.ember.data

import java.text.Normalizer

/**
 * Does an ebook go with an audiobook? Compares titles the way people write them differently
 * ("The Lantern Thief: A Novel (Unabridged)" and "Lantern Thief"), with the author's last name as a
 * tiebreaker. Scores: 3 same title, 2 one title contains the other, 1 most words shared; +1 same author.
 */
object EbookMatch {

    private val FILLER = Regex("\\s*[\\(\\[][^\\)\\]]*[\\)\\]]")
    private val LEADING = Regex("^(the|a|an)\\s+")

    /** A title cut down to what matters: no accents, case, punctuation, "(Unabridged)", subtitle or leading "The". */
    fun title(s: String): String {
        val noMarks = Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
        val main = noMarks.replace(FILLER, "").substringBefore(':').substringBefore(" - ")
        return main.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim().replace(LEADING, "")
    }

    fun lastName(author: String): String {
        val first = author.split(',', '&', ';').firstOrNull().orEmpty()
        return Normalizer.normalize(first, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
            .lowercase().replace(Regex("[^\\p{L}\\p{N} ]+"), " ").trim().split(Regex("\\s+")).lastOrNull().orEmpty()
    }

    fun score(ebookTitle: String, ebookAuthor: String, bookTitle: String, bookAuthor: String): Int {
        if (ebookTitle.isEmpty() || bookTitle.isEmpty()) return 0
        var s = when {
            ebookTitle == bookTitle -> 3
            (ebookTitle.length >= 4 && bookTitle.contains(ebookTitle)) || (bookTitle.length >= 4 && ebookTitle.contains(bookTitle)) -> 2
            else -> {
                val a = ebookTitle.split(' ').filter { it.length > 2 }.toSet()
                val b = bookTitle.split(' ').filter { it.length > 2 }.toSet()
                if (a.isNotEmpty() && b.isNotEmpty() && (a intersect b).size * 3 >= maxOf(a.size, b.size) * 2) 1 else 0
            }
        }
        if (s > 0 && ebookAuthor.isNotEmpty() && ebookAuthor == bookAuthor) s++
        return s
    }
}
