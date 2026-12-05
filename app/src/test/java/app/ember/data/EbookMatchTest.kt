package app.ember.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EbookMatchTest {
    private fun score(et: String, ea: String, bt: String, ba: String) =
        EbookMatch.score(EbookMatch.title(et), EbookMatch.lastName(ea), EbookMatch.title(bt), EbookMatch.lastName(ba))

    @Test fun titlesWrittenDifferentlyStillMatch() {
        assertEquals("lantern thief", EbookMatch.title("The Lantern Thief: A Novel (Unabridged)"))
        assertEquals(4, score("The Lantern Thief", "Ada Wren", "Lantern Thief (Unabridged)", "Ada Wren"))
        assertTrue(score("Pride and Prejudice", "Jane Austen", "Pride & Prejudice", "Jane Austen") >= 2)
        assertTrue(score("Fourth Wing", "Rebecca Yarros", "Fourth Wing (The Empyrean, Book 1)", "Rebecca Yarros") >= 3)
        assertEquals(3, score("Iron Flame", "", "Iron Flame", "Rebecca Yarros"))
    }

    @Test fun differentBooksDontMatch() {
        assertTrue(score("Iron Flame", "Rebecca Yarros", "Fourth Wing", "Rebecca Yarros") < 2)
        assertTrue(score("It", "Stephen King", "It Ends with Us", "Colleen Hoover") < 2)
        assertEquals(0, score("", "", "Dracula", "Bram Stoker"))
    }

    @Test fun authorsByLastName() {
        assertEquals("austen", EbookMatch.lastName("Jane Austen"))
        assertEquals("tolkien", EbookMatch.lastName("J. R. R. Tolkien & Christopher Tolkien"))
        assertEquals("bronte", EbookMatch.lastName("Charlotte Brontë"))
    }
}
