package app.ember.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.util.Base64
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** A book on its way to the watch. */
data class Transfer(val id: String, val title: String, val done: Long, val total: Long, val error: String? = null) {
    val fraction: Float get() = if (total > 0) (done.toFloat() / total).coerceIn(0f, 1f) else 0f
}

/**
 * Brings books from the phone onto the watch, one at a time, while the screen is off too (a
 * foreground service). Each file comes over its own channel and picks up where it stopped if the
 * phone goes out of reach.
 */
class WatchDownloads : Service() {

    companion object {
        private const val CHANNEL = "downloads"
        private const val NOTE_ID = 7
        private const val ACTION_ADD = "add"
        private const val ACTION_CANCEL = "cancel"

        private val _transfers = MutableStateFlow<Map<String, Transfer>>(emptyMap())
        /** Books waiting or on their way, by id (an error stays until you try again or cancel). */
        val transfers: StateFlow<Map<String, Transfer>> = _transfers

        fun add(context: Context, id: String, title: String) {
            _transfers.value = _transfers.value + (id to Transfer(id, title, 0, 0))
            context.startForegroundService(Intent(context, WatchDownloads::class.java).setAction(ACTION_ADD).putExtra("id", id))
        }

        fun cancel(context: Context, id: String) {
            _transfers.value = _transfers.value - id
            context.startService(Intent(context, WatchDownloads::class.java).setAction(ACTION_CANCEL).putExtra("id", id))
        }

        fun clearError(id: String) {
            val t = _transfers.value[id] ?: return
            if (t.error != null) _transfers.value = _transfers.value - id
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var worker: Job? = null
    private var current: String? = null
    private var currentJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        WatchStore.init(this)
        startForeground(NOTE_ID, note("Getting ready…", 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        when (intent?.action) {
            ACTION_CANCEL -> {
                val id = intent.getStringExtra("id")
                if (id != null && id == current) currentJob?.cancel()
                if (id != null) File(WatchStore.dirFor(id), "complete").takeIf { !it.exists() }?.let { WatchStore.dirFor(id).deleteRecursively() }
            }
        }
        if (worker?.isActive != true) worker = scope.launch { runQueue() }
        return START_NOT_STICKY
    }

    private suspend fun runQueue() {
        while (true) {
            val next = _transfers.value.values.firstOrNull { it.error == null } ?: break
            current = next.id
            val job = scope.launch { fetch(next.id) }
            currentJob = job
            job.join()
            current = null
            if (job.isCancelled) continue
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun update(id: String, f: (Transfer) -> Transfer) {
        val t = _transfers.value[id] ?: return
        val n = f(t)
        _transfers.value = _transfers.value + (id to n)
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTE_ID, note(n.title.ifBlank { "Book" }, (n.fraction * 100).toInt()))
    }

    private fun fail(id: String, message: String) = update(id) { it.copy(error = message) }

    private suspend fun phone(): Node? = runCatching {
        Wearable.getNodeClient(this).connectedNodes.await().sortedByDescending { it.isNearby }.firstOrNull()
    }.getOrNull()

    private suspend fun fetch(id: String) {
        try {
            val dir = WatchStore.dirFor(id).apply { mkdirs() }
            val node = phone() ?: return fail(id, "Can't reach your phone. Keep it nearby and try again.")
            // The book's details first.
            val manifestText = readText(node, "/ember/manifest/${WatchStore.encode(id)}")
            val m = runCatching { JSONObject(manifestText) }.getOrNull()
            if (m == null || !m.has("files")) return fail(id, "This book can't go to the watch.")
            val book = WatchStore.parse(m, dir)
            update(id) { it.copy(title = book.title, total = book.files.sumOf { f -> f.size }) }
            val total = book.files.sumOf { it.size }
            val have = book.files.sumOf { f -> maxOf(book.file(f).length(), File(book.file(f).path + ".part").length()) }
            if (total - have > WatchStore.freeBytes() - 150_000_000L) {
                return fail(id, "Not enough room on the watch (it needs ${mb(total - have)}). Remove a book first.")
            }
            m.optString("cover").takeIf { it.isNotBlank() }?.let { b64 ->
                runCatching { File(dir, "cover.jpg").writeBytes(Base64.decode(b64, Base64.DEFAULT)) }
            }
            File(dir, "manifest.json").writeText(m.apply { remove("cover") }.toString())
            for (f in book.files) {
                val dest = book.file(f)
                if (dest.exists() && (f.size <= 0 || dest.length() == f.size)) continue
                val part = File(dest.path + ".part")
                var attempts = 0
                while (true) {
                    val from = part.length()
                    val n = phone() ?: return fail(id, "Lost the phone. Keep it nearby and try again.")
                    val ok = readFile(n, "/ember/file/${WatchStore.encode(id)}/${f.idx}/$from", part) { got ->
                        val done = book.files.filter { it.idx < f.idx }.sumOf { it.size } + got
                        update(id) { it.copy(done = done) }
                    }
                    val complete = if (f.size > 0) part.length() >= f.size else ok && part.length() > 0
                    if (complete) break
                    if (++attempts > 6) return fail(id, "The transfer kept stopping. Try again with the phone close by.")
                    delay(3_000L * attempts)
                }
                part.renameTo(dest)
            }
            File(dir, "complete").writeText(System.currentTimeMillis().toString())
            // Start where you are on the phone (unless the watch has a newer place).
            WatchStore.adoptPhonePlace(id, m.optLong("p"), m.optLong("lp"), m.optInt("st"))
            WatchStore.refresh()
            _transfers.value = _transfers.value - id
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            fail(id, "Something went wrong: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    private suspend fun readText(node: Node, path: String): String {
        val client = Wearable.getChannelClient(this)
        val ch = client.openChannel(node.id, path).await()
        return try {
            client.getInputStream(ch).await().use { it.readBytes().toString(Charsets.UTF_8) }
        } finally {
            runCatching { client.close(ch).await() }
        }
    }

    /** Appends a file's bytes to [part]; false when the channel broke off. */
    private suspend fun readFile(node: Node, path: String, part: File, onProgress: (Long) -> Unit): Boolean {
        val client = Wearable.getChannelClient(this)
        val ch = runCatching { client.openChannel(node.id, path).await() }.getOrNull() ?: return false
        return try {
            client.getInputStream(ch).await().use { input ->
                FileOutputStream(part, true).use { out ->
                    val buf = ByteArray(128 * 1024)
                    var got = part.length()
                    var lastShown = 0L
                    while (scope.isActive) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        got += n
                        val now = System.currentTimeMillis()
                        if (now - lastShown > 700) {
                            lastShown = now
                            onProgress(got)
                        }
                    }
                    onProgress(got)
                }
            }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            false
        } finally {
            runCatching { client.close(ch).await() }
        }
    }

    private fun mb(bytes: Long) = if (bytes > 1_000_000_000) "%.1f GB".format(bytes / 1e9) else "${bytes / 1_000_000} MB"

    private fun note(title: String, percent: Int): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) nm.createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.tile_play)
            .setContentTitle("Saving to the watch")
            .setContentText("$title · $percent%")
            .setProgress(100, percent, percent == 0)
            .setOngoing(true)
            .setContentIntent(open)
            .build()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
