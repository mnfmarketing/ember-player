import XCTest
@testable import Ember

/// Ebooks: matching an ebook to its audiobook (the same cases as Android's EbookMatchTest), which files
/// count as ebooks, and reading what's inside them.
@MainActor
final class EbookTests: XCTestCase {

    private func score(_ et: String, _ ea: String, _ bt: String, _ ba: String) -> Int {
        EbookMatch.score(ebookTitle: EbookMatch.title(et), ebookAuthor: EbookMatch.lastName(ea), bookTitle: EbookMatch.title(bt), bookAuthor: EbookMatch.lastName(ba))
    }

    func testTitlesWrittenDifferentlyStillMatch() {
        XCTAssertEqual("lantern thief", EbookMatch.title("The Lantern Thief: A Novel (Unabridged)"))
        XCTAssertEqual(4, score("The Lantern Thief", "Ada Wren", "Lantern Thief (Unabridged)", "Ada Wren"))
        XCTAssertGreaterThanOrEqual(score("Pride and Prejudice", "Jane Austen", "Pride & Prejudice", "Jane Austen"), 2)
        XCTAssertGreaterThanOrEqual(score("Fourth Wing", "Rebecca Yarros", "Fourth Wing (The Empyrean, Book 1)", "Rebecca Yarros"), 3)
        XCTAssertEqual(3, score("Iron Flame", "", "Iron Flame", "Rebecca Yarros"))
    }

    func testDifferentBooksDontMatch() {
        XCTAssertLessThan(score("Iron Flame", "Rebecca Yarros", "Fourth Wing", "Rebecca Yarros"), 2)
        XCTAssertLessThan(score("It", "Stephen King", "It Ends with Us", "Colleen Hoover"), 2)
        XCTAssertEqual(0, score("", "", "Dracula", "Bram Stoker"))
    }

    func testAuthorsByLastName() {
        XCTAssertEqual("austen", EbookMatch.lastName("Jane Austen"))
        XCTAssertEqual("tolkien", EbookMatch.lastName("J. R. R. Tolkien & Christopher Tolkien"))
        XCTAssertEqual("bronte", EbookMatch.lastName("Charlotte Brontë"))
    }

    func testWhichFilesAreEbooks() {
        XCTAssertTrue(EbookInfo.isEbook("Book.epub", size: 500_000))
        XCTAssertTrue(EbookInfo.isEbook("Book.kepub.epub", size: -1))
        XCTAssertEqual("fbz", EbookInfo.extOf("Book.fb2.zip"))
        XCTAssertFalse(EbookInfo.isEbook("readme.txt", size: 90_000))
        XCTAssertFalse(EbookInfo.isEbook("Chapter notes.txt", size: 2_000))
        XCTAssertFalse(EbookInfo.isEbook("Bonus Map.pdf", size: 900_000))
        XCTAssertTrue(EbookInfo.isEbook("Night Ferry Timetable.pdf", size: 900_000))
        XCTAssertTrue(EbookInfo.isExtrasFolder("Extras"))
        XCTAssertFalse(EbookInfo.isExtrasFolder("Extraordinary Tales"))
        XCTAssertLessThan(EbookInfo.rank("Book.epub"), EbookInfo.rank("Book.mobi"))
        XCTAssertEqual(EbookInfo.baseName("Book.kepub.epub"), EbookInfo.baseName("Book.mobi"))
    }

    func testZipRoundTrip() {
        var w = ZipWriter()
        w.add("a.txt", "hello")
        w.add("dir/b.txt", "world")
        let z = ZipReader(data: w.finish())
        XCTAssertNotNil(z)
        XCTAssertEqual(z?.entries.count, 2)
        XCTAssertEqual(z?.read("dir/b.txt").map { String(decoding: $0, as: UTF8.self) }, "world")
    }

    func testReadsTheDemoEbooks() throws {
        let dir = FileManager.default.temporaryDirectory
        let epub = dir.appendingPathComponent("t.epub")
        try DemoEbooks.epub(title: "The Lantern Thief of Vell", author: "Ada Wren").write(to: epub)
        let e = EbookInfo.read(epub)
        XCTAssertEqual(e.title, "The Lantern Thief of Vell")
        XCTAssertEqual(e.author, "Ada Wren")

        let fb2 = dir.appendingPathComponent("t.fb2")
        try DemoEbooks.fb2().write(to: fb2)
        let f = EbookInfo.read(fb2)
        XCTAssertEqual(f.title, "A Field Guide to Vell")
        XCTAssertEqual(f.author, "Ada Wren")
        XCTAssertNotNil(f.description)

        let cbz = dir.appendingPathComponent("t.cbz")
        try DemoEbooks.cbz().write(to: cbz)
        XCTAssertNotNil(EbookInfo.read(cbz).cover)

        let pdf = dir.appendingPathComponent("t.pdf")
        try DemoEbooks.pdf().write(to: pdf)
        XCTAssertNotNil(EbookInfo.read(pdf).cover)
    }

    func testEbookKeysNeverTakeTheAudiobooksPlace() {
        XCTAssertEqual("e|afieldguidetovell|adawren", SyncKeys.book(title: "A Field Guide to Vell", author: "Ada Wren", external: false, ebook: true))
        XCTAssertNotEqual(SyncKeys.book(title: "Vell", author: "Ada Wren", external: false, ebook: true), SyncKeys.book(title: "Vell", author: "Ada Wren", external: false))
    }
}
