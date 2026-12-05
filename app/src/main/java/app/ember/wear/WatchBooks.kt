package app.ember.wear

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.PowerManager
import android.provider.OpenableColumns
import android.util.Base64
import app.ember.container
import app.ember.data.BookEntity
import app.ember.data.BookmarkEntity
import app.ember.data.CoverStore
import app.ember.data.ListenEventEntity
import app.ember.data.LibraryScanner
import app.ember.playback.PlaybackStatus
import app.ember.sync.SyncManager
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream

/**
 * The phone's side of books on the Galaxy Watch:
 *  - the list of your books for the watch to browse ("/ember/library", covers in "/ember/libcover/<id>");
 *  - sending a book's files when the watch asks (a channel per file, "/ember/file/<book>/<file>/<from byte>",
 *    and "/ember/manifest/<book>" for its details and chapters);
 *  - taking back what you listened to on the watch ("/ember/watchstate").
 */
object WatchBooks {

    private const val MAX_BOOKS = 250
    const val WATCH_DEVICE_PREFIX = "w-"

    private var lastLibrary = ""

    // ---------- The list ----------

    /** Sends your book list to the watch (and the covers it doesn't have yet). */
    suspend fun publishLibrary(context: Context, force: Boolean = false) = withContext(Dispatchers.IO) {
        try {
            if (Wearable.getNodeClient(context).connectedNodes.await().isEmpty()) return@withContext
            val c = context.container
            val dao = c.db.dao()
            val settings = c.settings.current()
            val books = dao.getBooks().filter { it.isPlayable }
            val upNext = settings.upNext
            val inProgress = books.filter { it.status == BookEntity.STATUS_IN_PROGRESS }.sortedByDescending { it.lastPlayedAt }
            val queued = upNext.mapNotNull { id -> books.firstOrNull { it.id == id } }
            val recent = books.sortedByDescending { it.addedAt }.take(12)
            val order = LinkedHashMap<String, Pair<BookEntity, String>>()
            inProgress.forEach { order.putIfAbsent(it.id, it to "progress") }
            queued.forEach { order.putIfAbsent(it.id, it to "upnext") }
            recent.forEach { order.putIfAbsent(it.id, it to "recent") }
            books.sortedBy { it.title.lowercase().removePrefix("the ").removePrefix("a ") }.forEach { order.putIfAbsent(it.id, it to "all") }
            val list = order.values.take(MAX_BOOKS)
            val arr = JSONArray()
            for ((b, section) in list) {
                arr.put(
                    JSONObject()
                        .put("id", b.id)
                        .put("t", b.title)
                        .put("a", b.author)
                        .put("s", b.series)
                        .put("p", b.positionMs)
                        .put("d", b.durationMs)
                        .put("st", b.status)
                        .put("lp", b.lastPlayedAt)
                        .put("sec", section)
                        .put("cv", b.coverPath ?: ""),
                )
            }
            val json = arr.toString()
            if (!force && json == lastLibrary) return@withContext
            val data = Wearable.getDataClient(context)
            data.putDataItem(
                PutDataMapRequest.create("/ember/library").apply {
                    dataMap.putString("json", json)
                    dataMap.putInt("back", settings.skipBackSec)
                    dataMap.putInt("forward", settings.skipForwardSec)
                }.asPutDataRequest().setUrgent(),
            ).await()
            lastLibrary = json
            // Covers: one small picture per book, sent once (and again when the cover changes).
            val prefs = context.getSharedPreferences("watch", Context.MODE_PRIVATE)
            val sent = prefs.getStringSet("covers", emptySet())!!.toMutableSet()
            val wanted = HashSet<String>()
            for ((b, _) in list) {
                val path = b.coverPath ?: continue
                val key = b.id + "|" + path + "|" + File(path).lastModified()
                wanted += key
                if (key in sent) continue
                val bytes = CoverStore.decodeFile(path, 120)?.let { bmp ->
                    ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 75, it) }.toByteArray()
                } ?: continue
                data.putDataItem(
                    PutDataMapRequest.create("/ember/libcover/${Uri.encode(b.id)}").apply { dataMap.putAsset("cover", Asset.createFromBytes(bytes)) }.asPutDataRequest(),
                ).await()
                sent += key
            }
            // Covers of books that are gone.
            for (key in sent.toList()) {
                if (key in wanted) continue
                val id = key.substringBefore('|')
                if (list.none { it.first.id == id }) {
                    runCatching { data.deleteDataItems(Uri.Builder().scheme("wear").path("/ember/libcover/${Uri.encode(id)}").build()).await() }
                }
                sent -= key
            }
            prefs.edit().putStringSet("covers", sent).apply()
        } catch (e: Exception) {
            // No watch, or Wear OS isn't on this phone.
        }
    }

    // ---------- Sending a book ----------

    /** The watch opened a channel: send what it asked for, then close. */
    suspend fun serve(context: Context, channel: ChannelClient.Channel) = withContext(Dispatchers.IO) {
        val client = Wearable.getChannelClient(context)
        val parts = channel.path.removePrefix("/ember/").split("/")
        val wake = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ember:watch-send").apply { setReferenceCounted(false); acquire(30 * 60_000L) }
        var out: OutputStream? = null
        try {
            out = client.getOutputStream(channel).await()
            when (parts.firstOrNull()) {
                "manifest" -> {
                    val json = manifest(context, Uri.decode(parts.getOrNull(1) ?: ""))
                    out.write((json?.toString() ?: "{}").toByteArray())
                }
                "file" -> {
                    val bookId = Uri.decode(parts.getOrNull(1) ?: "")
                    val idx = parts.getOrNull(2)?.toIntOrNull() ?: -1
                    val from = parts.getOrNull(3)?.toLongOrNull() ?: 0L
                    val track = context.container.db.dao().getTracks(bookId).firstOrNull { it.idx == idx }
                    val input = track?.let { open(context, it.uri, from) }
                    input?.use { it.copyTo(out, 256 * 1024) }
                }
            }
            out.flush()
        } catch (e: Exception) {
            // The watch went out of range or cancelled; it asks again from where it got to.
        } finally {
            runCatching { out?.close() }
            runCatching { client.close(channel).await() }
            wake.release()
        }
    }

    /** A book's details for the watch: files (with sizes), chapters, your place and a cover. */
    suspend fun manifest(context: Context, bookId: String): JSONObject? {
        val c = context.container
        val dao = c.db.dao()
        val b = dao.getBook(bookId)?.takeIf { it.isPlayable } ?: return null
        val tracks = dao.getTracks(bookId)
        if (tracks.isEmpty()) return null
        val settings = c.settings.current()
        val files = JSONArray()
        for (t in tracks) {
            files.put(
                JSONObject()
                    .put("idx", t.idx)
                    .put("ext", extOf(context, t.uri))
                    .put("d", t.durationMs)
                    .put("size", sizeOf(context, t.uri)),
            )
        }
        val chapters = JSONArray()
        for (ch in dao.getChapters(bookId)) chapters.put(JSONObject().put("t", ch.title).put("s", ch.startMs).put("e", ch.endMs))
        val cover = b.coverPath?.let { path ->
            CoverStore.decodeFile(path, 360)?.let { bmp ->
                Base64.encodeToString(ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 80, it) }.toByteArray(), Base64.NO_WRAP)
            }
        }
        return JSONObject()
            .put("id", b.id)
            .put("title", b.title)
            .put("author", b.author)
            .put("narrator", b.narrator)
            .put("d", b.durationMs)
            .put("p", b.positionMs)
            .put("lp", b.lastPlayedAt)
            .put("st", b.status)
            .put("speed", b.speed.toDouble())
            .put("back", settings.skipBackSec)
            .put("forward", settings.skipForwardSec)
            .put("files", files)
            .put("chapters", chapters)
            .put("cover", cover ?: "")
    }

    private suspend fun extOf(context: Context, uri: String): String {
        val name = when {
            uri.startsWith(LibraryScanner.DRIVE_TRACK_PREFIX) -> runCatching { context.container.drive.name(driveId(uri)) }.getOrDefault("")
            else -> displayName(context, uri) ?: Uri.decode(uri).substringAfterLast('/')
        }
        return name.substringAfterLast('.', "m4b").lowercase().filter { it.isLetterOrDigit() }.take(5).ifBlank { "m4b" }
    }

    private fun displayName(context: Context, uri: String): String? = runCatching {
        val u = Uri.parse(uri)
        if (u.scheme == "file") return@runCatching u.lastPathSegment
        context.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { q -> if (q.moveToFirst()) q.getString(0) else null }
    }.getOrNull()

    private suspend fun sizeOf(context: Context, uri: String): Long {
        if (uri.startsWith(LibraryScanner.DRIVE_TRACK_PREFIX)) {
            val id = driveId(uri)
            context.container.downloads.driveLocal(id)?.let { return it.length() }
            return runCatching { context.container.drive.size(id) }.getOrDefault(0L)
        }
        val u = Uri.parse(uri)
        if (u.scheme == "file") return File(u.path ?: "").length()
        return runCatching {
            context.contentResolver.query(u, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { q -> if (q.moveToFirst() && !q.isNull(0)) q.getLong(0) else 0L } ?: 0L
        }.getOrDefault(0L)
    }

    private fun driveId(uri: String) = uri.removePrefix(LibraryScanner.DRIVE_TRACK_PREFIX).substringBefore('|')

    /** The file's bytes from [from] on: from the phone, a downloaded Drive book, or straight from Drive. */
    private suspend fun open(context: Context, uri: String, from: Long): InputStream? {
        if (uri.startsWith(LibraryScanner.DRIVE_TRACK_PREFIX)) {
            val id = driveId(uri)
            context.container.downloads.driveLocal(id)?.let { f -> return f.inputStream().also { it.skipFully(from) } }
            return context.container.drive.openStream(id, from)
        }
        val u = Uri.parse(uri)
        val input = if (u.scheme == "file") File(u.path ?: return null).inputStream() else context.contentResolver.openInputStream(u)
        return input?.also { it.skipFully(from) }
    }

    private fun InputStream.skipFully(n: Long) {
        var left = n
        while (left > 0) {
            val s = skip(left)
            if (s <= 0) {
                if (read() < 0) return
                left--
            } else {
                left -= s
            }
        }
    }

    // ---------- What you listened to on the watch ----------

    /**
     * Brings the watch's listening into the library: your place (when the watch is newer), finished
     * books, bookmarks, listening log entries and minutes. The book in the phone's player asks first.
     */
    suspend fun merge(context: Context, json: String) = withContext(Dispatchers.IO) {
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return@withContext
        val c = context.container
        val dao = c.db.dao()
        val device = WATCH_DEVICE_PREFIX + o.optString("device")
        var changed = false
        o.optJSONObject("books")?.let { books ->
            for (id in books.keys()) {
                val w = books.optJSONObject(id) ?: continue
                val b = dao.getBook(id) ?: continue
                val p = w.optLong("p")
                val lp = w.optLong("lp")
                if (lp > b.lastPlayedAt + 1_000) {
                    val loaded = PlaybackStatus.loadedId.value == id
                    when {
                        loaded && PlaybackStatus.isPlaying.value -> Unit
                        loaded -> c.sync.prompt.value = SyncManager.Prompt(id, p, "Galaxy Watch", lp, "watch:$id")
                        else -> dao.setPlace(id, p.coerceIn(0, maxOf(b.durationMs, p)), lp)
                    }
                    changed = true
                }
                if (w.optInt("st") == BookEntity.STATUS_FINISHED && b.status != BookEntity.STATUS_FINISHED) {
                    dao.setStatus(id, BookEntity.STATUS_FINISHED, w.optLong("f").takeIf { it > 0 } ?: System.currentTimeMillis())
                    changed = true
                }
            }
        }
        o.optJSONArray("marks")?.let { marks ->
            for (i in 0 until marks.length()) {
                val m = marks.optJSONObject(i) ?: continue
                val at = m.optLong("c")
                val bookId = m.optString("b")
                if (at <= 0 || dao.getBook(bookId) == null) continue
                if (dao.getBookmarksCreatedAt(at).any { it.bookId == bookId }) continue
                dao.insertBookmark(BookmarkEntity(bookId = bookId, positionMs = m.optLong("p"), note = m.optString("n").ifBlank { "Saved on the watch" }, chapterTitle = m.optString("ch"), createdAt = at))
                changed = true
            }
        }
        o.optJSONArray("events")?.let { events ->
            val byBook = HashMap<String, MutableSet<String>>()
            val rows = ArrayList<ListenEventEntity>()
            for (i in 0 until events.length()) {
                val e = events.optJSONObject(i) ?: continue
                val bookId = e.optString("b")
                val uid = device + ":" + e.optString("u")
                val have = byBook.getOrPut(bookId) { dao.getListenLog(bookId).map { it.uid }.toMutableSet() }
                if (uid in have || dao.getBook(bookId) == null) continue
                have += uid
                rows += ListenEventEntity(
                    bookId = bookId, at = e.optLong("at"), kind = e.optInt("k"), positionMs = e.optLong("p"), toMs = e.optLong("to", -1),
                    speed = e.optDouble("s", 1.0).toFloat(), reason = e.optInt("r"), uid = uid, device = device,
                )
            }
            if (rows.isNotEmpty()) {
                dao.insertListenEvents(rows)
                changed = true
            }
        }
        o.optJSONObject("days")?.let { days ->
            val prefs = context.getSharedPreferences("watch", Context.MODE_PRIVATE)
            val applied = runCatching { JSONObject(prefs.getString("days", "{}") ?: "{}") }.getOrDefault(JSONObject())
            for (k in days.keys()) {
                val day = k.toLongOrNull() ?: continue
                val ms = days.optLong(k)
                val key = "$device|$k"
                val delta = ms - applied.optLong(key)
                if (delta > 0) {
                    dao.addListening(day, delta)
                    applied.put(key, ms)
                    changed = true
                }
            }
            prefs.edit().putString("days", applied.toString()).apply()
        }
        if (changed) {
            c.sync.request("watch", 2_000)
            publishLibrary(context, force = true)
        }
    }
}
