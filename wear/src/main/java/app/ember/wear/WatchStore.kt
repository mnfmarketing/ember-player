package app.ember.wear

import android.content.Context
import android.net.Uri
import android.os.StatFs
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.time.LocalDate

/** A book saved on the watch. */
data class WatchBook(
    val id: String,
    val title: String,
    val author: String,
    val durationMs: Long,
    val files: List<WatchFile>,
    val chapters: List<WatchChapter>,
    val back: Int,
    val forward: Int,
    val speed: Float,
    val dir: File,
) {
    val cover: File get() = File(dir, "cover.jpg")
    fun file(f: WatchFile) = File(dir, "f${f.idx}.${f.ext}")
    val bytes: Long get() = files.sumOf { file(it).length() }
}

data class WatchFile(val idx: Int, val ext: String, val durationMs: Long, val size: Long)
data class WatchChapter(val title: String, val startMs: Long, val endMs: Long)

/** Where you are in a book on the watch. */
data class WatchPlace(val positionMs: Long, val lastPlayedAt: Long, val status: Int, val finishedAt: Long, val speed: Float)

/**
 * Books saved on the watch, and what you've listened to on it: places, bookmarks, the listening log
 * and minutes per day. All of it goes back to the phone ("/ember/watchstate") whenever it's in reach.
 */
object WatchStore {

    const val STATUS_IN_PROGRESS = 1
    const val STATUS_FINISHED = 2
    private const val KEEP_EVENTS = 400

    private lateinit var app: Context
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var state = JSONObject()
    private var publishJob: Job? = null

    private val _books = MutableStateFlow<List<WatchBook>>(emptyList())
    /** Books saved on the watch (complete ones). */
    val books: StateFlow<List<WatchBook>> = _books

    private val _places = MutableStateFlow<Map<String, WatchPlace>>(emptyMap())
    val places: StateFlow<Map<String, WatchPlace>> = _places

    @Synchronized
    fun init(context: Context) {
        if (::app.isInitialized) return
        app = context.applicationContext
        state = runCatching { JSONObject(stateFile.readText()) }.getOrDefault(JSONObject())
        if (state.optString("device").isBlank()) state.put("device", java.util.UUID.randomUUID().toString().take(12))
        refresh()
        emitPlaces()
    }

    private val root: File get() = File(app.filesDir, "books").apply { mkdirs() }
    private val stateFile: File get() = File(app.filesDir, "watch-state.json")

    fun dirFor(id: String): File {
        val hash = MessageDigest.getInstance("SHA-1").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }.take(20)
        return File(root, hash)
    }

    fun book(id: String): WatchBook? = _books.value.firstOrNull { it.id == id }

    /** Reads the saved books from storage. */
    fun refresh() {
        val list = root.listFiles()?.mapNotNull { dir ->
            if (!File(dir, "complete").exists()) return@mapNotNull null
            runCatching { parse(JSONObject(File(dir, "manifest.json").readText()), dir) }.getOrNull()
        } ?: emptyList()
        _books.value = list.sortedByDescending { place(it.id)?.lastPlayedAt ?: 0L }
    }

    fun parse(o: JSONObject, dir: File): WatchBook {
        val files = o.optJSONArray("files") ?: JSONArray()
        val chapters = o.optJSONArray("chapters") ?: JSONArray()
        return WatchBook(
            id = o.getString("id"),
            title = o.optString("title"),
            author = o.optString("author"),
            durationMs = o.optLong("d"),
            files = (0 until files.length()).map { i ->
                val f = files.getJSONObject(i)
                WatchFile(f.optInt("idx"), f.optString("ext", "m4b"), f.optLong("d"), f.optLong("size"))
            },
            chapters = (0 until chapters.length()).map { i ->
                val c = chapters.getJSONObject(i)
                WatchChapter(c.optString("t"), c.optLong("s"), c.optLong("e"))
            },
            back = o.optInt("back", 15),
            forward = o.optInt("forward", 30),
            speed = o.optDouble("speed", 1.0).toFloat(),
            dir = dir,
        )
    }

    /** Free space on the watch, in bytes. */
    fun freeBytes(): Long = runCatching { StatFs(app.filesDir.path).availableBytes }.getOrDefault(0L)

    fun remove(id: String) {
        dirFor(id).deleteRecursively()
        refresh()
    }

    // ---------- Places ----------

    fun place(id: String): WatchPlace? = _places.value[id]

    private fun emitPlaces() {
        val b = state.optJSONObject("books") ?: JSONObject()
        _places.value = b.keys().asSequence().associateWith { k ->
            val o = b.getJSONObject(k)
            WatchPlace(o.optLong("p"), o.optLong("lp"), o.optInt("st"), o.optLong("f"), o.optDouble("sp", 0.0).toFloat())
        }
    }

    @Synchronized
    fun savePlace(id: String, positionMs: Long, playedAt: Long = System.currentTimeMillis(), finished: Boolean = false, speed: Float? = null) {
        val books = state.optJSONObject("books") ?: JSONObject().also { state.put("books", it) }
        val o = books.optJSONObject(id) ?: JSONObject().also { books.put(id, it) }
        o.put("p", positionMs).put("lp", playedAt)
        if (finished) o.put("st", STATUS_FINISHED).put("f", playedAt) else if (o.optInt("st") != STATUS_FINISHED) o.put("st", STATUS_IN_PROGRESS)
        if (speed != null) o.put("sp", speed.toDouble())
        save()
        emitPlaces()
    }

    /** The phone's place, when it's newer than the watch's (you listened on the phone since). */
    @Synchronized
    fun adoptPhonePlace(id: String, positionMs: Long, playedAt: Long, status: Int) {
        val books = state.optJSONObject("books") ?: JSONObject().also { state.put("books", it) }
        val o = books.optJSONObject(id)
        if (o != null && o.optLong("lp") >= playedAt) return
        val n = (o ?: JSONObject().also { books.put(id, it) }).put("p", positionMs).put("lp", playedAt).put("st", status)
        books.put(id, n)
        saveLocal()
        emitPlaces()
    }

    // ---------- Bookmarks, log and minutes ----------

    @Synchronized
    fun addBookmark(id: String, positionMs: Long, chapter: String) {
        val marks = state.optJSONArray("marks") ?: JSONArray().also { state.put("marks", it) }
        marks.put(JSONObject().put("b", id).put("c", System.currentTimeMillis()).put("p", positionMs).put("ch", chapter).put("n", "Saved on the watch"))
        while (marks.length() > 200) marks.remove(0)
        save()
    }

    /** A listening log entry (kinds and reasons as on the phone). */
    @Synchronized
    fun log(id: String, kind: Int, positionMs: Long, toMs: Long = -1, speed: Float = 1f, reason: Int = 0) {
        val events = state.optJSONArray("events") ?: JSONArray().also { state.put("events", it) }
        val seq = state.optLong("seq") + 1
        state.put("seq", seq)
        events.put(JSONObject().put("u", seq).put("b", id).put("at", System.currentTimeMillis()).put("k", kind).put("p", positionMs).put("to", toMs).put("s", speed.toDouble()).put("r", reason))
        while (events.length() > KEEP_EVENTS) events.remove(0)
        save()
    }

    @Synchronized
    fun addListened(ms: Long) {
        if (ms <= 0) return
        val days = state.optJSONObject("days") ?: JSONObject().also { state.put("days", it) }
        val today = LocalDate.now().toEpochDay().toString()
        days.put(today, days.optLong(today) + ms)
        // Only the last few weeks matter (the phone adds what's new).
        val cutoff = LocalDate.now().toEpochDay() - 45
        days.keys().asSequence().toList().filter { (it.toLongOrNull() ?: 0) < cutoff }.forEach { days.remove(it) }
        saveLocal()
    }

    private fun saveLocal() {
        runCatching {
            val tmp = File(stateFile.path + ".tmp")
            tmp.writeText(state.toString())
            tmp.renameTo(stateFile)
        }
    }

    private fun save() {
        saveLocal()
        publishSoon()
    }

    /** Sends what you listened to on the watch to the phone (it's kept until the phone is in reach). */
    fun publishSoon(delayMs: Long = 3_000) {
        if (!::app.isInitialized) return
        publishJob?.cancel()
        publishJob = scope.launch {
            delay(delayMs)
            val json = synchronized(this@WatchStore) { state.toString() }
            runCatching {
                Wearable.getDataClient(app).putDataItem(
                    PutDataMapRequest.create("/ember/watchstate").apply { dataMap.putString("json", json) }.asPutDataRequest().setUrgent(),
                ).await()
            }
        }
    }

    fun encode(id: String): String = Uri.encode(id)
}
