package app.ember.data

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.util.Base64
import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.URLDecoder
import java.util.zip.ZipFile
import java.util.zip.ZipInputStream

/**
 * Ebooks: which files count, which format to prefer when a book comes in several, and the title,
 * author, series and cover inside each (read here so ebooks on their own look right in the library;
 * the reader itself draws the pages).
 */
object EbookInfo {

    data class Info(
        val title: String? = null,
        val author: String? = null,
        val series: String? = null,
        val seriesIndex: Float? = null,
        val description: String? = null,
        val cover: ByteArray? = null,
    )

    /** Best first: when a folder has the same book as an EPUB and a MOBI, the EPUB is the one used. */
    private val RANK = listOf("epub", "kepub", "azw3", "mobi", "azw", "prc", "fb2", "fbz", "docx", "md", "markdown", "html", "htm", "xhtml", "txt", "cbz", "pdf")

    /** Everything the reader opens. */
    val EXT: Set<String> = RANK.toSet()

    /** Formats that go with an audiobook in the same folder (text files there are usually notes, PDFs are extras). */
    val COMPANION_EXT = setOf("epub", "kepub", "azw3", "mobi", "azw", "prc", "fb2", "fbz")

    /** Text-like files only count as ebooks when they're big enough to be a book (not a readme). */
    private val TEXTY = setOf("txt", "md", "markdown", "html", "htm", "xhtml", "docx")
    private val NOT_BOOKS = Regex("^(readme|read me|license|licence|changelog|info|notes?|description|desc|index|toc|contents|nfo|metadata|cover)\\b", RegexOption.IGNORE_CASE)

    fun extOf(name: String): String {
        val n = name.lowercase()
        if (n.endsWith(".fb2.zip")) return "fbz"
        if (n.endsWith(".kepub.epub")) return "kepub"
        return n.substringAfterLast('.', "")
    }

    fun rank(name: String): Int = RANK.indexOf(extOf(name)).let { if (it < 0) 99 else it }

    /** Is this file an ebook on its own? [size] is in bytes (-1 if unknown). */
    fun isEbook(name: String, size: Long): Boolean {
        val ext = extOf(name)
        if (ext !in EXT) return false
        if (ext == "pdf" && EXTRA_PDF.containsMatchIn(name.substringBeforeLast('.'))) return false
        if (ext in TEXTY) {
            if (NOT_BOOKS.containsMatchIn(name.substringBeforeLast('.').trim())) return false
            if (size in 0 until 30_000) return false
        }
        return true
    }

    fun isCompanion(name: String): Boolean = extOf(name) in COMPANION_EXT

    private val EXTRAS_FOLDER = Regex("^(extras?|bonus( material)?|supplements?|supplementary|maps?|pdfs?|artwork|art|scans?|booklets?|covers?|images?)$", RegexOption.IGNORE_CASE)
    private val EXTRA_PDF = Regex("\\b(maps?|bonus|supplement(al|ary)?|booklet|extras?|companion|appendix|artwork|glossary|family tree|chart|illustrations?)\\b", RegexOption.IGNORE_CASE)

    /** A folder of extras that come with an audiobook (maps, a bonus PDF): nothing in it is a book on its own. */
    fun isExtrasFolder(name: String): Boolean = EXTRAS_FOLDER.matches(name.trim())

    /** The base name used to pair "Book.epub" with "Book.mobi" (and "Book.kepub.epub"). */
    fun baseName(name: String): String = name.lowercase().removeSuffix(".fb2.zip").removeSuffix(".kepub.epub").substringBeforeLast('.')

    /** Reads what's inside a downloaded or copied ebook file. Never throws. */
    fun read(file: File, name: String): Info = try {
        when (extOf(name)) {
            "epub", "kepub" -> epub(file)
            "mobi", "azw", "azw3", "prc" -> mobi(file.readBytes())
            "fb2" -> file.inputStream().use { fb2(it) }
            "fbz" -> ZipFile(file).use { z -> z.entries().asSequence().firstOrNull { it.name.endsWith(".fb2", true) }?.let { e -> z.getInputStream(e).use { fb2(it) } } } ?: Info()
            "cbz" -> cbz(file)
            "pdf" -> Info(cover = pdfCover(file))
            "docx" -> docx(file)
            "html", "htm", "xhtml" -> Info(title = Regex("<title[^>]*>([^<]{1,200})</title>", RegexOption.IGNORE_CASE).find(file.readText().take(20_000))?.groupValues?.get(1)?.trim()?.let(::unescape))
            else -> Info()
        }
    } catch (e: Throwable) {
        Info()
    }

    // EPUB: META-INF/container.xml → the package file → title, creators, series, cover.

    private fun epub(file: File): Info = ZipFile(file).use { z ->
        val container = z.getEntry("META-INF/container.xml") ?: return Info()
        val opfPath = z.getInputStream(container).use { s ->
            var path: String? = null
            parse(s) { p -> if (p.name == "rootfile" && path == null) path = p.attr("full-path") }
            path
        } ?: return Info()
        val opf = z.getEntry(opfPath) ?: return Info()
        val dir = opfPath.substringBeforeLast('/', "")
        var title: String? = null
        val creators = mutableListOf<String>()
        var series: String? = null
        var seriesIndex: Float? = null
        var description: String? = null
        var coverId: String? = null
        var coverHref: String? = null
        val items = HashMap<String, String>()
        z.getInputStream(opf).use { s ->
            parse(s, text = { tag, text ->
                when (tag) {
                    "title" -> if (title == null) title = text
                    "creator" -> creators += text
                    "description" -> if (description == null) description = text
                    "collection-meta" -> if (series == null) series = text
                }
            }) { p ->
                when (p.name) {
                    "meta" -> {
                        val n = p.attr("name")
                        val content = p.attr("content")
                        when {
                            n == "cover" -> coverId = content
                            n == "calibre:series" -> series = content
                            n == "calibre:series_index" -> seriesIndex = content?.toFloatOrNull()
                        }
                        if (p.attr("property") == "belongs-to-collection") p.textTag = "collection-meta"
                    }
                    "item" -> {
                        val id = p.attr("id") ?: ""
                        val href = p.attr("href") ?: ""
                        items[id] = href
                        if (p.attr("properties")?.split(' ')?.contains("cover-image") == true) coverHref = href
                    }
                    "title", "creator", "description" -> p.textTag = p.name
                }
            }
        }
        val href = coverHref ?: coverId?.let { items[it] } ?: items.entries.firstOrNull { (k, v) -> k.contains("cover", true) && v.matches(Regex(".*\\.(jpe?g|png|gif|webp)$", RegexOption.IGNORE_CASE)) }?.value
        val cover = href?.let { h ->
            val path = resolve(dir, URLDecoder.decode(h, "UTF-8"))
            z.getEntry(path)?.let { e -> z.getInputStream(e).use { it.readBytes() } }
        }
        Info(title?.trim(), creators.joinToString(", ").ifBlank { null }, series?.trim(), seriesIndex, description?.let(::stripTags), cover)
    }

    private fun resolve(dir: String, href: String): String {
        val parts = (if (dir.isEmpty()) emptyList() else dir.split('/')).toMutableList()
        for (seg in href.split('/')) {
            when (seg) {
                ".." -> if (parts.isNotEmpty()) parts.removeAt(parts.size - 1)
                ".", "" -> {}
                else -> parts += seg
            }
        }
        return parts.joinToString("/")
    }

    // MOBI / AZW / AZW3: the Palm database header, then the MOBI header and its EXTH records.

    private fun mobi(b: ByteArray): Info {
        fun u16(o: Int) = ((b[o].toInt() and 0xff) shl 8) or (b[o + 1].toInt() and 0xff)
        fun u32(o: Int) = ((b[o].toLong() and 0xff) shl 24) or ((b[o + 1].toLong() and 0xff) shl 16) or ((b[o + 2].toLong() and 0xff) shl 8) or (b[o + 3].toLong() and 0xff)
        if (b.size < 80) return Info()
        val records = u16(76)
        fun recStart(i: Int) = u32(78 + i * 8).toInt()
        val r0 = recStart(0)
        if (String(b, r0 + 16, 4, Charsets.ISO_8859_1) != "MOBI") return Info()
        val mobiLen = u32(r0 + 20).toInt()
        val encoding = u32(r0 + 28).toInt()
        val charset = if (encoding == 65001) Charsets.UTF_8 else charset("windows-1252")
        val nameOff = u32(r0 + 84).toInt()
        val nameLen = u32(r0 + 88).toInt()
        var title = runCatching { String(b, r0 + nameOff, nameLen, charset) }.getOrNull()
        val firstImage = u32(r0 + 108).toInt()
        val hasExth = (u32(r0 + 128) and 0x40L) != 0L
        val authors = mutableListOf<String>()
        var description: String? = null
        var coverOffset = -1
        if (hasExth) {
            val e = r0 + 16 + mobiLen
            if (String(b, e, 4, Charsets.ISO_8859_1) == "EXTH") {
                val count = u32(e + 8).toInt()
                var p = e + 12
                repeat(count) {
                    if (p + 8 > b.size) return@repeat
                    val type = u32(p).toInt()
                    val len = u32(p + 4).toInt()
                    if (len < 8 || p + len > b.size) return@repeat
                    val data = b.copyOfRange(p + 8, p + len)
                    when (type) {
                        100 -> authors += String(data, charset).trim()
                        103 -> description = String(data, charset)
                        503 -> title = String(data, charset)
                        201 -> if (data.size >= 4) coverOffset = ((data[0].toInt() and 0xff) shl 24) or ((data[1].toInt() and 0xff) shl 16) or ((data[2].toInt() and 0xff) shl 8) or (data[3].toInt() and 0xff)
                    }
                    p += len
                }
            }
        }
        val cover = if (coverOffset >= 0 && firstImage > 0) {
            val i = firstImage + coverOffset
            if (i < records) {
                val start = recStart(i)
                val end = if (i + 1 < records) recStart(i + 1) else b.size
                if (end > start) b.copyOfRange(start, end) else null
            } else {
                null
            }
        } else {
            null
        }
        return Info(title?.trim()?.ifBlank { null }, authors.joinToString(", ").ifBlank { null }, description = description?.let(::stripTags), cover = cover)
    }

    // FictionBook 2: title-info, and the cover kept as base64 inside the file.

    private fun fb2(s: InputStream): Info {
        var title: String? = null
        val authors = mutableListOf<String>()
        var series: String? = null
        var seriesIndex: Float? = null
        var coverRef: String? = null
        var cover: ByteArray? = null
        var inTitleInfo = false
        var inAuthor = false
        val name = mutableListOf<String>()
        var binaryId: String? = null
        val p = Xml.newPullParser()
        p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
        p.setInput(s, null)
        var text = StringBuilder()
        while (true) {
            when (p.next()) {
                XmlPullParser.END_DOCUMENT -> break
                XmlPullParser.START_TAG -> {
                    val tag = p.name.substringAfter(':')
                    text = StringBuilder()
                    when (tag) {
                        "title-info" -> inTitleInfo = true
                        "author" -> if (inTitleInfo) { inAuthor = true; name.clear() }
                        "sequence" -> if (inTitleInfo && series == null) { series = p.getAttributeValue(null, "name"); seriesIndex = p.getAttributeValue(null, "number")?.toFloatOrNull() }
                        "image" -> if (inTitleInfo && coverRef == null) coverRef = (0 until p.attributeCount).firstNotNullOfOrNull { i -> p.getAttributeValue(i).takeIf { p.getAttributeName(i).endsWith("href") } }?.removePrefix("#")
                        "binary" -> binaryId = p.getAttributeValue(null, "id")
                    }
                }
                XmlPullParser.TEXT -> text.append(p.text)
                XmlPullParser.END_TAG -> {
                    val tag = p.name.substringAfter(':')
                    val t = text.toString().trim()
                    when (tag) {
                        "title-info" -> inTitleInfo = false
                        "book-title" -> if (inTitleInfo && title == null) title = t
                        "first-name", "middle-name", "last-name", "nickname" -> if (inAuthor && t.isNotEmpty()) name += t
                        "author" -> if (inAuthor) { inAuthor = false; if (name.isNotEmpty()) authors += name.joinToString(" ") }
                        "binary" -> {
                            if (binaryId != null && binaryId == coverRef) cover = runCatching { Base64.decode(t, Base64.DEFAULT) }.getOrNull()
                            binaryId = null
                        }
                    }
                    text = StringBuilder()
                }
            }
        }
        return Info(title, authors.joinToString(", ").ifBlank { null }, series, seriesIndex, cover = cover)
    }

    // Comics: the first page is the cover.

    private fun cbz(file: File): Info = ZipFile(file).use { z ->
        val images = z.entries().asSequence().filter { !it.isDirectory && it.name.matches(Regex(".*\\.(jpe?g|png|gif|webp|avif)$", RegexOption.IGNORE_CASE)) && !it.name.contains("__MACOSX") }
            .sortedWith { a, b -> LibraryScanner.naturalCompare(a.name, b.name) }.toList()
        Info(cover = images.firstOrNull()?.let { e -> z.getInputStream(e).use { it.readBytes() } })
    }

    /** Comics from a stream (a folder on the phone), without copying the whole archive. */
    fun cbzCover(open: () -> InputStream?): ByteArray? = try {
        val names = open()?.use { s -> ZipInputStream(s).use { z -> generateSequence { z.nextEntry }.filter { !it.isDirectory }.map { it.name }.toList() } }.orEmpty()
        val first = names.filter { it.matches(Regex(".*\\.(jpe?g|png|gif|webp)$", RegexOption.IGNORE_CASE)) && !it.contains("__MACOSX") }
            .sortedWith { a, b -> LibraryScanner.naturalCompare(a, b) }.firstOrNull()
        first?.let { want -> open()?.use { s -> ZipInputStream(s).use { z -> generateSequence { z.nextEntry }.firstOrNull { it.name == want }?.let { z.readBytes() } } } }
    } catch (e: Throwable) {
        null
    }

    fun pdfCover(file: File): ByteArray? = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pdfCover(it) }

    fun pdfCover(fd: ParcelFileDescriptor): ByteArray? = try {
        PdfRenderer(fd).use { r ->
            if (r.pageCount == 0) return null
            r.openPage(0).use { page ->
                val w = 600
                val h = (w.toFloat() * page.height / page.width.coerceAtLeast(1)).toInt().coerceIn(200, 1200)
                val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bmp.eraseColor(Color.WHITE)
                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                ByteArrayOutputStream().use { out -> bmp.compress(Bitmap.CompressFormat.JPEG, 88, out); bmp.recycle(); out.toByteArray() }
            }
        }
    } catch (e: Throwable) {
        null
    }

    private fun docx(file: File): Info = ZipFile(file).use { z ->
        val e = z.getEntry("docProps/core.xml") ?: return Info()
        var title: String? = null
        var author: String? = null
        z.getInputStream(e).use { s ->
            parse(s, text = { tag, t -> if (tag == "title") title = t else if (tag == "creator") author = t }) { p ->
                if (p.name == "title" || p.name == "creator") p.textTag = p.name
            }
        }
        Info(title?.ifBlank { null }, author?.ifBlank { null })
    }

    // A small namespace-blind XML walker.

    private class Tag(val parser: XmlPullParser) {
        val name: String get() = parser.name.substringAfter(':')
        var textTag: String? = null
        fun attr(n: String): String? = (0 until parser.attributeCount).firstNotNullOfOrNull { i ->
            parser.getAttributeValue(i).takeIf { parser.getAttributeName(i).substringAfter(':') == n }
        }
    }

    private fun parse(s: InputStream, text: (String, String) -> Unit = { _, _ -> }, onStart: (Tag) -> Unit) {
        val p = Xml.newPullParser()
        p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
        p.setInput(s, null)
        val tag = Tag(p)
        var collecting: String? = null
        val sb = StringBuilder()
        while (true) {
            when (p.next()) {
                XmlPullParser.END_DOCUMENT -> return
                XmlPullParser.START_TAG -> {
                    tag.textTag = null
                    onStart(tag)
                    if (tag.textTag != null) { collecting = tag.textTag; sb.setLength(0) }
                }
                XmlPullParser.TEXT -> if (collecting != null) sb.append(p.text)
                XmlPullParser.END_TAG -> if (collecting != null) {
                    val t = sb.toString().trim()
                    if (t.isNotEmpty()) text(collecting!!, t)
                    collecting = null
                }
            }
        }
    }

    private fun stripTags(s: String): String = unescape(s.replace(Regex("<br\\s*/?>|</p>", RegexOption.IGNORE_CASE), "\n").replace(Regex("<[^>]+>"), "")).replace(Regex("\n{3,}"), "\n\n").trim()

    private fun unescape(s: String) = s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&nbsp;", " ")
}
