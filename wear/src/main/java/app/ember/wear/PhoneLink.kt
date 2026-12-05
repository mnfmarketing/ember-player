package app.ember.wear

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

/** What the phone says is playing. */
data class NowPlaying(
    val hasMedia: Boolean,
    val title: String,
    val author: String,
    val chapter: String,
    val playing: Boolean,
    val sleepEndsAt: Long,
    val sleepChapter: Boolean,
    val backSec: Int,
    val forwardSec: Int,
    val positionMs: Long,
    val durationMs: Long,
)

/** A book in your library on the phone. [section]: "progress", "upnext", "recent" or "all". */
data class LibraryBook(
    val id: String,
    val title: String,
    val author: String,
    val series: String,
    val positionMs: Long,
    val durationMs: Long,
    val status: Int,
    val lastPlayedAt: Long,
    val section: String,
) {
    val progress: Float get() = if (status == 2) 1f else if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
}

/**
 * The watch's side of the link to Ember on the phone: reads what's playing (and the cover)
 * from the Wear OS data layer, and sends button presses as messages.
 */
class PhoneLink(private val context: Context) : DataClient.OnDataChangedListener {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val _now = MutableStateFlow<NowPlaying?>(null)
    val now: StateFlow<NowPlaying?> = _now
    private val _cover = MutableStateFlow<ImageBitmap?>(null)
    val cover: StateFlow<ImageBitmap?> = _cover
    /** Null until we've checked; false when the phone can't be reached. */
    private val _phone = MutableStateFlow<Boolean?>(null)
    val phone: StateFlow<Boolean?> = _phone

    private val _library = MutableStateFlow<List<LibraryBook>?>(null)
    /** Your books on the phone (null until the phone has sent them). */
    val library: StateFlow<List<LibraryBook>?> = _library
    private val _covers = MutableStateFlow<Map<String, ImageBitmap>>(emptyMap())
    /** Small covers for the book list, by book id. */
    val covers: StateFlow<Map<String, ImageBitmap>> = _covers

    /** For screenshots without a phone. */
    var demo = false

    fun start() {
        if (demo) {
            _now.value = NowPlaying(true, "Pride and Prejudice", "Jane Austen", "Chapter 3", true, System.currentTimeMillis() + 23 * 60_000L, false, 15, 30, 1_800_000, 41_000_000)
            _phone.value = true
            _library.value = Demo.library()
            return
        }
        Wearable.getDataClient(context).addListener(this)
        scope.launch {
            load()
            send("status")
            send("library")
        }
    }

    fun stop() {
        if (!demo) Wearable.getDataClient(context).removeListener(this)
    }

    /** Sends a button press to the phone ("toggle", "back", "forward", "bookmark", "sleep" with minutes, "chapter" with 1 or -1). */
    fun send(cmd: String, arg: String = "") {
        if (demo) return
        scope.launch {
            try {
                val nodes = Wearable.getNodeClient(context).connectedNodes.await()
                _phone.value = nodes.isNotEmpty()
                nodes.forEach { node ->
                    Wearable.getMessageClient(context).sendMessage(node.id, "/ember/$cmd", arg.toByteArray()).await()
                }
            } catch (e: Exception) {
                _phone.value = false
            }
        }
    }

    private suspend fun load() {
        try {
            val client = Wearable.getDataClient(context)
            for (path in listOf("/ember/now", "/ember/cover", "/ember/library")) {
                val items = client.getDataItems(Uri.Builder().scheme("wear").path(path).build()).await()
                try {
                    items.forEach { read(it) }
                } finally {
                    items.release()
                }
            }
            // The list's covers, all at once.
            val covers = client.getDataItems(Uri.Builder().scheme("wear").path("/ember/libcover/").build(), DataClient.FILTER_PREFIX).await()
            try {
                val assets = covers.mapNotNull { item ->
                    val id = item.uri.path?.removePrefix("/ember/libcover/") ?: return@mapNotNull null
                    DataMapItem.fromDataItem(item).dataMap.getAsset("cover")?.let { Uri.decode(id) to it }
                }
                scope.launch {
                    val map = HashMap<String, ImageBitmap>()
                    for ((id, asset) in assets) decode(asset)?.let { map[id] = it }
                    _covers.value = _covers.value + map
                }
            } finally {
                covers.release()
            }
        } catch (e: Exception) {
        }
    }

    override fun onDataChanged(events: DataEventBuffer) {
        events.forEach { e -> if (e.type == DataEvent.TYPE_CHANGED) read(e.dataItem) }
    }

    private fun read(item: DataItem) {
        val map = DataMapItem.fromDataItem(item).dataMap
        when (item.uri.path) {
            "/ember/now" -> _now.value = NowPlaying(
                hasMedia = map.getBoolean("hasMedia"),
                title = map.getString("title") ?: "",
                author = map.getString("author") ?: "",
                chapter = map.getString("chapter") ?: "",
                playing = map.getBoolean("playing"),
                sleepEndsAt = map.getLong("sleepEndsAt"),
                sleepChapter = map.getBoolean("sleepChapter"),
                backSec = map.getInt("back", 15),
                forwardSec = map.getInt("forward", 30),
                positionMs = map.getLong("position"),
                durationMs = map.getLong("duration"),
            )
            "/ember/cover" -> {
                val asset = map.getAsset("cover")
                if (asset == null) _cover.value = null else scope.launch { _cover.value = decode(asset) }
            }
            "/ember/library" -> readLibrary(map.getString("json") ?: "[]")
            else -> {
                val path = item.uri.path ?: return
                if (path.startsWith("/ember/libcover/")) {
                    val id = Uri.decode(path.removePrefix("/ember/libcover/"))
                    val asset = map.getAsset("cover") ?: return
                    scope.launch { decode(asset)?.let { _covers.value = _covers.value + (id to it) } }
                }
            }
        }
    }

    private fun readLibrary(json: String) {
        val arr = runCatching { org.json.JSONArray(json) }.getOrNull() ?: return
        val list = (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            LibraryBook(o.optString("id"), o.optString("t"), o.optString("a"), o.optString("s"), o.optLong("p"), o.optLong("d"), o.optInt("st"), o.optLong("lp"), o.optString("sec"))
        }
        _library.value = list
        // Listened on the phone since? The watch's copy starts from there.
        for (b in list) if (WatchStore.book(b.id) != null && WatchPlayerService.now.value?.bookId != b.id) {
            WatchStore.adoptPhonePlace(b.id, b.positionMs, b.lastPlayedAt, b.status)
        }
    }

    private suspend fun decode(asset: Asset): ImageBitmap? = withContext(Dispatchers.IO) {
        try {
            Wearable.getDataClient(context).getFdForAsset(asset).await().inputStream.use { BitmapFactory.decodeStream(it) }?.asImageBitmap()
        } catch (e: Exception) {
            null
        }
    }
}
