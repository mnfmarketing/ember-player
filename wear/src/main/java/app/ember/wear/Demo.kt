package app.ember.wear

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** A made-up library for screenshots and the emulator check (no phone there). */
object Demo {

    fun library(): List<LibraryBook> {
        val now = System.currentTimeMillis()
        return listOf(
            LibraryBook("demo-0", "Pride and Prejudice", "Jane Austen", "", 1_800_000, 41_000_000, 1, now - 60_000, "progress"),
            LibraryBook("demo-3", "The Time Machine", "H. G. Wells", "", 900_000, 12_000_000, 1, now - 86_400_000, "progress"),
            LibraryBook("demo-watch", "Frankenstein", "Mary Shelley", "", 0, 180_000, 0, 0, "upnext"),
            LibraryBook("demo-6", "Good Wives", "Louisa May Alcott", "March Family", 0, 30_000_000, 0, 0, "upnext"),
            LibraryBook("demo-2", "Dracula", "Bram Stoker", "", 0, 55_000_000, 0, 0, "recent"),
            LibraryBook("demo-7", "The Hound of the Baskervilles", "Arthur Conan Doyle", "", 0, 22_000_000, 0, 0, "recent"),
            LibraryBook("demo-4", "Treasure Island", "Robert Louis Stevenson", "", 26_000_000, 26_000_000, 2, now - 9 * 86_400_000L, "all"),
            LibraryBook("demo-5", "Little Women", "Louisa May Alcott", "March Family", 40_000_000, 40_000_000, 2, now - 3 * 86_400_000L, "all"),
        )
    }

    /** A short book saved on the watch (three one-minute chapters of a quiet tone), so the watch's player can be checked. */
    fun ensureSavedBook(context: Context) {
        WatchStore.init(context)
        val dir = WatchStore.dirFor("demo-watch")
        if (File(dir, "complete").exists()) return
        dir.mkdirs()
        val files = JSONArray()
        for (i in 0 until 2) {
            val f = File(dir, "f$i.wav")
            writeTone(f, 90, if (i == 0) 330.0 else 392.0)
            files.put(JSONObject().put("idx", i).put("ext", "wav").put("d", 90_000).put("size", f.length()))
        }
        val chapters = JSONArray()
            .put(JSONObject().put("t", "Letter 1").put("s", 0).put("e", 60_000))
            .put(JSONObject().put("t", "Letter 2").put("s", 60_000).put("e", 120_000))
            .put(JSONObject().put("t", "Chapter 1").put("s", 120_000).put("e", 180_000))
        File(dir, "manifest.json").writeText(
            JSONObject().put("id", "demo-watch").put("title", "Frankenstein").put("author", "Mary Shelley").put("d", 180_000)
                .put("files", files).put("chapters", chapters).put("back", 15).put("forward", 30).put("speed", 1.0).toString(),
        )
        File(dir, "complete").writeText("demo")
        WatchStore.refresh()
    }

    private fun writeTone(f: File, seconds: Int, hz: Double) {
        val rate = 8000
        val n = rate * seconds
        val data = ByteArray(n * 2)
        for (i in 0 until n) {
            val v = (Math.sin(2 * Math.PI * hz * i / rate) * 900).toInt()
            data[i * 2] = v.toByte()
            data[i * 2 + 1] = (v shr 8).toByte()
        }
        fun le32(v: Int) = byteArrayOf(v.toByte(), (v shr 8).toByte(), (v shr 16).toByte(), (v shr 24).toByte())
        fun le16(v: Int) = byteArrayOf(v.toByte(), (v shr 8).toByte())
        f.outputStream().use { o ->
            o.write("RIFF".toByteArray()); o.write(le32(36 + data.size)); o.write("WAVE".toByteArray())
            o.write("fmt ".toByteArray()); o.write(le32(16)); o.write(le16(1)); o.write(le16(1)); o.write(le32(rate)); o.write(le32(rate * 2)); o.write(le16(2)); o.write(le16(16))
            o.write("data".toByteArray()); o.write(le32(data.size)); o.write(data)
        }
    }
}
