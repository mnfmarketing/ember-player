package app.ember.wear

import android.content.ComponentName
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** What the watch's own player is doing. */
data class WatchNow(
    val bookId: String,
    val title: String,
    val author: String,
    val chapter: String,
    val chapterIndex: Int,
    val chapterCount: Int,
    val playing: Boolean,
    val positionMs: Long,
    val durationMs: Long,
    val speed: Float,
    val back: Int,
    val forward: Int,
    val sleepEndsAt: Long,
    val sleepChapter: Boolean,
)

/**
 * Plays books saved on the watch, to Bluetooth earbuds or the watch's speaker. Shows up in the
 * watch's media controls like any player. Your place, bookmarks and listening log are kept in
 * [WatchStore] and go back to the phone.
 */
class WatchPlayerService : MediaSessionService() {

    companion object {
        private val _now = MutableStateFlow<WatchNow?>(null)
        val now: StateFlow<WatchNow?> = _now
        internal var instance: WatchPlayerService? = null

        // Listening log kinds and pause reasons (the same numbers as the phone).
        const val PLAY = 1
        const val PAUSE = 2
        const val SKIP = 3
        const val JUMP = 4
        const val REASON_SLEEP = 1
        const val REASON_UNPLUGGED = 2
        const val REASON_FINISHED = 4
    }

    private lateinit var player: ExoPlayer
    private var session: MediaSession? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var book: WatchBook? = null
    private var offsets = LongArray(0)
    private var sleepEndsAt = 0L
    private var sleepChapter = false
    private var lastTick = 0L
    private var pauseReason = 0

    override fun onCreate() {
        super.onCreate()
        WatchStore.init(this)
        player = ExoPlayer.Builder(this)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setSeekBackIncrementMs(15_000)
            .setSeekForwardIncrementMs(30_000)
            .build()
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                val b = book ?: return
                if (isPlaying) {
                    lastTick = System.currentTimeMillis()
                    WatchStore.log(b.id, PLAY, globalPosition(), speed = player.playbackParameters.speed)
                } else {
                    countListening()
                    if (player.playbackState != Player.STATE_ENDED) {
                        WatchStore.log(b.id, PAUSE, globalPosition(), speed = player.playbackParameters.speed, reason = pauseReason)
                        savePlace()
                    }
                    pauseReason = 0
                }
                publish()
                runCatching { androidx.wear.tiles.TileService.getUpdater(this@WatchPlayerService).requestUpdate(EmberTileService::class.java) }
            }

            override fun onPlaybackStateChanged(state: Int) {
                val b = book ?: return
                if (state == Player.STATE_ENDED) {
                    countListening()
                    WatchStore.log(b.id, PAUSE, b.durationMs, reason = REASON_FINISHED)
                    WatchStore.savePlace(b.id, b.durationMs, finished = true)
                }
                publish()
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY) pauseReason = REASON_UNPLUGGED
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = publish()
        })
        session = MediaSession.Builder(this, player).build()
        instance = this
        scope.launch { tick() }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** Opens a saved book at your place (or keeps it if it's the one already loaded). */
    fun load(id: String, play: Boolean) {
        val b = WatchStore.book(id) ?: return
        if (book?.id != id) {
            if (book != null) savePlace()
            book = b
            offsets = LongArray(b.files.size)
            var acc = 0L
            b.files.forEachIndexed { i, f ->
                offsets[i] = acc
                acc += f.durationMs
            }
            val art = runCatching { b.cover.readBytes() }.getOrNull()
            val items = b.files.map { f ->
                MediaItem.Builder()
                    .setMediaId("${b.id}#${f.idx}")
                    .setUri(Uri.fromFile(b.file(f)))
                    .setMediaMetadata(
                        MediaMetadata.Builder()
                            .setTitle(b.title)
                            .setArtist(b.author)
                            .apply { if (art != null) setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER) }
                            .build(),
                    )
                    .build()
            }
            val place = WatchStore.place(id)
            val start = if (place?.status == WatchStore.STATUS_FINISHED) 0L else (place?.positionMs ?: 0L)
            val (index, inFile) = locate(start)
            player.setMediaItems(items, index, inFile)
            player.setPlaybackParameters(PlaybackParameters(place?.speed?.takeIf { it > 0 } ?: b.speed))
            player.prepare()
            sleepEndsAt = 0
            sleepChapter = false
        }
        if (play) player.play()
        publish()
    }

    fun toggle() {
        if (player.isPlaying) player.pause() else {
            if (player.playbackState == Player.STATE_ENDED) seekGlobal(0)
            player.play()
        }
    }

    fun skip(forward: Boolean) {
        val b = book ?: return
        val from = globalPosition()
        val to = (from + if (forward) b.forward * 1000L else -b.back * 1000L).coerceIn(0, totalDuration())
        seekGlobal(to)
        WatchStore.log(b.id, SKIP, from, to, player.playbackParameters.speed)
    }

    fun chapter(dir: Int) {
        val b = book ?: return
        val pos = globalPosition()
        val i = chapterIndex(pos)
        val target = when {
            dir < 0 && i >= 0 && pos - b.chapters[i].startMs > 3_000 -> b.chapters[i].startMs
            else -> b.chapters.getOrNull(i + dir)?.startMs ?: return
        }
        seekGlobal(target)
        WatchStore.log(b.id, JUMP, pos, target, player.playbackParameters.speed)
    }

    fun jumpTo(ms: Long) {
        val b = book ?: return
        val from = globalPosition()
        seekGlobal(ms)
        WatchStore.log(b.id, JUMP, from, ms, player.playbackParameters.speed)
    }

    fun setSpeed(s: Float) {
        player.setPlaybackParameters(PlaybackParameters(s))
        book?.let { WatchStore.savePlace(it.id, globalPosition(), speed = s) }
        publish()
    }

    fun bookmark() {
        val b = book ?: return
        val pos = globalPosition()
        WatchStore.addBookmark(b.id, pos, b.chapters.getOrNull(chapterIndex(pos))?.title ?: "")
    }

    /** Minutes, -1 for the end of the chapter, 0 to turn it off. */
    fun sleep(minutes: Int) {
        sleepChapter = minutes < 0
        sleepEndsAt = if (minutes > 0) System.currentTimeMillis() + minutes * 60_000L else 0L
        publish()
    }

    private fun locate(globalMs: Long): Pair<Int, Long> {
        if (offsets.isEmpty()) return 0 to globalMs
        var i = offsets.indexOfLast { it <= globalMs }.coerceAtLeast(0)
        // Files whose length isn't known yet (0): stay in the first one.
        if (book?.files?.getOrNull(i)?.durationMs == 0L) i = 0
        return i to (globalMs - offsets[i])
    }

    private fun seekGlobal(ms: Long) {
        val (i, inFile) = locate(ms)
        player.seekTo(i, inFile)
        publish()
    }

    private fun globalPosition(): Long = (offsets.getOrNull(player.currentMediaItemIndex) ?: 0L) + player.currentPosition.coerceAtLeast(0)

    private fun totalDuration(): Long = book?.durationMs?.takeIf { it > 0 } ?: offsets.lastOrNull()?.plus(player.duration.coerceAtLeast(0)) ?: 0L

    private fun chapterIndex(pos: Long): Int = book?.chapters?.indexOfLast { it.startMs <= pos } ?: -1

    private fun savePlace() {
        val b = book ?: return
        WatchStore.savePlace(b.id, globalPosition(), speed = player.playbackParameters.speed)
    }

    private fun countListening() {
        val now = System.currentTimeMillis()
        if (lastTick > 0) WatchStore.addListened(now - lastTick)
        lastTick = 0
    }

    /** Every second: the sleep timer, and saving your place now and then while playing. */
    private suspend fun tick() {
        var n = 0
        while (scope.isActive) {
            delay(1_000)
            val b = book ?: continue
            if (!player.isPlaying) continue
            val pos = globalPosition()
            if (sleepEndsAt in 1..System.currentTimeMillis()) {
                sleepEndsAt = 0
                pauseReason = REASON_SLEEP
                player.pause()
            } else if (sleepChapter) {
                val i = chapterIndex(pos)
                val end = b.chapters.getOrNull(i)?.endMs ?: 0
                if (end > 0 && pos >= end - 900) {
                    sleepChapter = false
                    pauseReason = REASON_SLEEP
                    player.pause()
                }
            }
            if (++n % 15 == 0) {
                countListening()
                lastTick = System.currentTimeMillis()
                savePlace()
            }
            publish()
        }
    }

    private fun publish() {
        val b = book
        if (b == null) {
            _now.value = null
            return
        }
        val pos = globalPosition()
        val ci = chapterIndex(pos)
        _now.value = WatchNow(
            bookId = b.id,
            title = b.title,
            author = b.author,
            chapter = b.chapters.getOrNull(ci)?.title ?: "",
            chapterIndex = ci,
            chapterCount = b.chapters.size,
            playing = player.isPlaying || (player.playWhenReady && player.playbackState == Player.STATE_BUFFERING),
            positionMs = pos,
            durationMs = totalDuration(),
            speed = player.playbackParameters.speed,
            back = b.back,
            forward = b.forward,
            sleepEndsAt = sleepEndsAt,
            sleepChapter = sleepChapter,
        )
    }

    /** Closing the app's task from recents while paused: let the player go. */
    override fun onTaskRemoved(rootIntent: android.content.Intent?) {
        if (!player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        savePlace()
        countListening()
        instance = null
        _now.value = null
        scope.cancel()
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }
}

/** The app's handle on the watch player: starts the service and runs commands on it. */
object WatchPlayback {
    private var controller: MediaController? = null

    /** You chose the watch's speaker (until the app is closed). */
    var speakerOk = false

    /** Connects to the player service (starting it), then runs [block] on it. */
    suspend fun with(context: Context, block: (WatchPlayerService) -> Unit) {
        if (WatchPlayerService.instance == null || controller == null) {
            val token = SessionToken(context, ComponentName(context, WatchPlayerService::class.java))
            controller = runCatching { MediaController.Builder(context, token).buildAsync().await() }.getOrNull()
        }
        var tries = 0
        while (WatchPlayerService.instance == null && tries++ < 20) delay(100)
        WatchPlayerService.instance?.let(block)
    }

    /** Earbuds or another Bluetooth audio device connected to the watch. */
    fun hasEarbuds(context: Context): Boolean {
        val am = context.getSystemService(AudioManager::class.java)
        val types = setOf(
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
        )
        return am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in types }
    }
}
