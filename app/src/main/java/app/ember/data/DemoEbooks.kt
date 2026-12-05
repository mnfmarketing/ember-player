package app.ember.data

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Small ebooks made on the phone for the demo library (and the emulator checks): one per kind of file. */
object DemoEbooks {

    private val opening = listOf(
        "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
        "However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.",
        "“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”",
        "Mr. Bennet replied that he had not.",
        "“But it is,” returned she; “for Mrs. Long has just been here, and she told me all about it.”",
        "Mr. Bennet made no answer.",
        "“Do you not want to know who has taken it?” cried his wife impatiently.",
        "“You want to tell me, and I have no objection to hearing it.”",
        "This was invitation enough.",
    )

    private val chapters = listOf("Chapter 1", "Chapter 2", "Chapter 3", "Chapter 4")

    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    /** The same few paragraphs, enough of them to fill several pages. */
    private fun paragraphs(chapter: Int): List<String> = (0 until 4).flatMap { opening }.drop(chapter).take(30)

    fun epub(target: File) {
        val tmp = File(target.path + ".part")
        ZipOutputStream(tmp.outputStream()).use { z ->
            // The mimetype comes first and uncompressed.
            val mime = "application/epub+zip".toByteArray()
            z.putNextEntry(ZipEntry("mimetype").apply {
                method = ZipEntry.STORED
                size = mime.size.toLong()
                compressedSize = mime.size.toLong()
                crc = CRC32().apply { update(mime) }.value
            })
            z.write(mime)
            z.closeEntry()
            fun put(name: String, text: String) {
                z.putNextEntry(ZipEntry(name))
                z.write(text.toByteArray())
                z.closeEntry()
            }
            put(
                "META-INF/container.xml",
                """<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>""",
            )
            val items = chapters.indices.joinToString("") { """<item id="c$it" href="c$it.xhtml" media-type="application/xhtml+xml"/>""" }
            val spine = chapters.indices.joinToString("") { """<itemref idref="c$it"/>""" }
            put(
                "OEBPS/content.opf",
                """<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">ember-demo-pride</dc:identifier><dc:title>Pride and Prejudice</dc:title><dc:creator>Jane Austen</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>$items</manifest><spine>$spine</spine></package>""",
            )
            val navItems = chapters.indices.joinToString("") { """<li><a href="c$it.xhtml">${chapters[it]}</a></li>""" }
            put(
                "OEBPS/nav.xhtml",
                """<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>$navItems</ol></nav></body></html>""",
            )
            chapters.forEachIndexed { i, title ->
                val body = paragraphs(i).joinToString("") { "<p>${esc(it)}</p>" }
                put("OEBPS/c$i.xhtml", """<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>$title</title></head><body><h1>$title</h1>$body</body></html>""")
            }
        }
        tmp.renameTo(target)
    }

    fun fb2(target: File) {
        val sections = (1..4).joinToString("") { n ->
            "<section><title><p>Part $n</p></title>" + (0 until 12).joinToString("") { k ->
                "<p>${esc(listOf("Brass and salt and lamplight", "The ferry crosses only at night", "Every lantern in Vell was lit by someone who meant to come back for it", "The market smells of rope and rain")[(n + k) % 4])}. ${esc(opening[(n * 3 + k) % opening.size])}</p>"
            } + "</section>"
        }
        target.writeText(
            """<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>fantasy</genre><author><first-name>Ada</first-name><last-name>Wren</last-name></author><book-title>A Field Guide to Vell</book-title><annotation><p>Maps, ferries and lanterns: a traveller's notes on the harbor city of Vell.</p></annotation><lang>en</lang></title-info></description><body>$sections</body></FictionBook>""",
        )
    }

    fun cbz(target: File) {
        val colors = listOf(Color.rgb(22, 72, 92), Color.rgb(82, 54, 30), Color.rgb(40, 60, 40), Color.rgb(90, 30, 50))
        ZipOutputStream(target.outputStream()).use { z ->
            colors.forEachIndexed { i, c ->
                val bmp = Bitmap.createBitmap(600, 900, Bitmap.Config.ARGB_8888)
                val cv = Canvas(bmp)
                cv.drawColor(c)
                val ink = Paint().apply { color = Color.rgb(251, 231, 181); isAntiAlias = true; style = Paint.Style.STROKE; strokeWidth = 8f }
                cv.drawRect(RectF(30f, 30f, 570f, 870f), ink)
                for (p in 0 until 3) cv.drawRect(RectF(60f, 70f + p * 260f, 540f, 300f + p * 260f), ink)
                val text = Paint().apply { color = Color.rgb(251, 231, 181); isAntiAlias = true; textSize = 44f; isFakeBoldText = true }
                cv.drawText(if (i == 0) "HARBOR COMICS" else "Page ${i + 1}", 90f, 200f, text)
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, out)
                bmp.recycle()
                z.putNextEntry(ZipEntry("page%02d.jpg".format(i + 1)))
                z.write(out.toByteArray())
                z.closeEntry()
            }
        }
    }

    fun pdf(target: File) {
        val doc = android.graphics.pdf.PdfDocument()
        val ink = Paint().apply { color = Color.rgb(40, 30, 20); isAntiAlias = true; textSize = 18f }
        val head = Paint(ink).apply { textSize = 34f; isFakeBoldText = true }
        for (n in 1..3) {
            val page = doc.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, n).create())
            val c = page.canvas
            c.drawText(if (n == 1) "Night Ferry Timetable" else "Crossings, page $n", 60f, 100f, head)
            for (r in 0 until 24) c.drawText("Pier ${r % 6 + 1}   ${8 + r / 2}:${if (r % 2 == 0) "00" else "30"} pm   Vell Harbor → Glass Isle", 60f, 160f + r * 26f, ink)
            doc.finishPage(page)
        }
        target.outputStream().use { doc.writeTo(it) }
        doc.close()
    }
}
