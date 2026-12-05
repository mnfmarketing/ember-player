package app.ember.wear

import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bedtime
import androidx.compose.material.icons.rounded.BookmarkAdd
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.LibraryBooks
import androidx.compose.material.icons.rounded.List
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.SdStorage
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material.icons.rounded.Watch
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.Icon
import androidx.wear.compose.material.ListHeader
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import androidx.wear.compose.navigation.SwipeDismissableNavHost
import androidx.wear.compose.navigation.composable
import androidx.wear.compose.navigation.rememberSwipeDismissableNavController
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Ember = Color(0xFFE2683C)
private val Ink = Color(0xFFFBF5F0)
private val InkSoft = Color(0xB3FBF5F0)
private val Glass = Color(0x33FFFFFF)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WatchStore.init(applicationContext)
        val demo = intent.getBooleanExtra("demo", false)
        if (demo) Demo.ensureSavedBook(applicationContext)
        val link = PhoneLink(applicationContext).apply { this.demo = demo }
        val start = intent.getStringExtra("screen")
        setContent { EmberWatch(link, start, demo) }
    }

    /** Opened again with a screen to show (the emulator check): start over on that screen. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.hasExtra("screen")) {
            setIntent(intent)
            recreate()
        }
    }
}

/** The routes: home (your books), book/<id>, phone (the phone's player), watch (the watch's player) and pickers. */
@Composable
fun EmberWatch(link: PhoneLink, startScreen: String? = null, demo: Boolean = false) {
    DisposableEffect(link) {
        link.start()
        onDispose { link.stop() }
    }
    val nav = rememberSwipeDismissableNavController()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Opening straight onto what's playing: the watch's player, else the phone's (swipe right for your books).
    LaunchedEffect(Unit) {
        when {
            startScreen == "sleep" -> nav.navigate("phone").also { nav.navigate("phonesleep") }
            startScreen == "main" -> nav.navigate("phone")
            startScreen == "watch" && demo -> {
                WatchPlayback.with(context) { it.load("demo-watch", play = true) }
                nav.navigate("watch")
            }
            startScreen != null && startScreen.startsWith("book:") -> nav.navigate("book/" + WatchStore.encode(startScreen.removePrefix("book:")))
            startScreen != null && startScreen != "home" -> nav.navigate(startScreen)
            startScreen == "home" -> Unit
            WatchPlayerService.now.value?.playing == true -> nav.navigate("watch")
            else -> {
                // Wait briefly for the phone's answer.
                repeat(20) {
                    val n = link.now.value
                    if (n != null) {
                        if (n.playing) nav.navigate("phone")
                        return@LaunchedEffect
                    }
                    delay(100)
                }
            }
        }
    }
    val playOnWatch: (String) -> Unit = { id ->
        if (demo || WatchPlayback.speakerOk || WatchPlayback.hasEarbuds(context)) {
            scope.launch { WatchPlayback.with(context) { it.load(id, play = true) } }
            nav.navigate("watch")
        } else {
            nav.navigate("speaker/" + WatchStore.encode(id))
        }
    }
    MaterialTheme(colors = Colors(primary = Ember, onPrimary = Color(0xFF1A0E09), background = Color.Black, onBackground = Ink)) {
        Scaffold(timeText = { TimeText() }) {
            SwipeDismissableNavHost(navController = nav, startDestination = "home") {
                composable("home") {
                    HomeScreen(
                        link,
                        onBook = { nav.navigate("book/" + WatchStore.encode(it)) },
                        onPhone = { nav.navigate("phone") },
                        onWatch = { nav.navigate("watch") },
                        onAll = { nav.navigate("all") },
                        onStorage = { nav.navigate("storage") },
                    )
                }
                composable("all") { AllBooksScreen(link) { nav.navigate("book/" + WatchStore.encode(it)) } }
                composable("book/{id}") { e ->
                    val id = android.net.Uri.decode(e.arguments?.getString("id") ?: "")
                    BookScreen(
                        link, id,
                        onPlayWatch = { playOnWatch(id) },
                        onPlayPhone = {
                            link.send("play", id)
                            nav.navigate("phone")
                        },
                    )
                }
                composable("phone") { NowPlayingScreen(link, onSleep = { nav.navigate("phonesleep") }) }
                composable("phonesleep") { SleepPicker(link) { nav.popBackStack() } }
                composable("watch") {
                    WatchPlayerScreen(
                        onSleep = { nav.navigate("watchsleep") },
                        onSpeed = { nav.navigate("speed") },
                        onChapters = { nav.navigate("chapters") },
                    )
                }
                composable("watchsleep") { WatchSleepPicker { nav.popBackStack() } }
                composable("speed") { SpeedPicker { nav.popBackStack() } }
                composable("chapters") { ChapterPicker { nav.popBackStack() } }
                composable("speaker/{id}") { e ->
                    val id = android.net.Uri.decode(e.arguments?.getString("id") ?: "")
                    SpeakerPrompt(
                        onSpeaker = {
                            WatchPlayback.speakerOk = true
                            nav.popBackStack()
                            playOnWatch(id)
                        },
                        onEarbuds = {
                            nav.popBackStack()
                            openBluetooth(context)
                        },
                    )
                }
                composable("storage") { StorageScreen { nav.navigate("book/" + WatchStore.encode(it)) } }
            }
        }
    }
}

private fun openBluetooth(context: android.content.Context) {
    val wear = Intent("com.google.android.clockwork.settings.connectivity.bluetooth.ACTION_BLUETOOTH_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(wear) }.onFailure {
        runCatching { context.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}

// ---------- Your books ----------

@Composable
private fun HomeScreen(link: PhoneLink, onBook: (String) -> Unit, onPhone: () -> Unit, onWatch: () -> Unit, onAll: () -> Unit, onStorage: () -> Unit) {
    val library by link.library.collectAsState()
    val covers by link.covers.collectAsState()
    val now by link.now.collectAsState()
    val phone by link.phone.collectAsState()
    val watchNow by WatchPlayerService.now.collectAsState()
    val saved by WatchStore.books.collectAsState()
    val places by WatchStore.places.collectAsState()
    val transfers by WatchDownloads.transfers.collectAsState()
    val state = rememberScalingLazyListState()
    val lib = library.orEmpty()
    ScalingLazyColumn(Modifier.fillMaxSize(), state = state, horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("Ember", color = Ember) } }
        watchNow?.let { w ->
            item {
                Chip(
                    onClick = onWatch,
                    label = { Text(w.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    secondaryLabel = { Text(if (w.playing) "Playing on the watch" else "Paused on the watch", maxLines = 1) },
                    icon = { Icon(if (w.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, null) },
                    colors = ChipDefaults.primaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        now?.takeIf { it.hasMedia || it.title.isNotBlank() }?.let { n ->
            item {
                Chip(
                    onClick = onPhone,
                    label = { Text(n.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    secondaryLabel = { Text(if (n.playing) "Playing on your phone" else "On your phone", maxLines = 1) },
                    icon = { Icon(Icons.Rounded.PhoneAndroid, null) },
                    colors = if (watchNow == null) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        // Saved on the watch, and on their way.
        if (saved.isNotEmpty() || transfers.isNotEmpty()) item { ListHeader { Text("On this watch", color = InkSoft) } }
        items(saved, key = { "w:" + it.id }) { b ->
            val p = places[b.id]
            val pct = if (p?.status == WatchStore.STATUS_FINISHED) 100 else if (b.durationMs > 0) ((p?.positionMs ?: 0) * 100 / b.durationMs).toInt() else 0
            BookChip(b.title, if (pct > 0) "$pct% · on the watch" else "On the watch", covers[b.id] ?: rememberFileCover(b), onClick = { onBook(b.id) })
        }
        items(transfers.values.toList(), key = { "t:" + it.id }) { t ->
            BookChip(
                t.title.ifBlank { lib.firstOrNull { it.id == t.id }?.title ?: "Book" },
                t.error ?: if (t.total > 0) "Saving · ${(t.fraction * 100).toInt()}%" else "Waiting to save",
                covers[t.id],
                onClick = { onBook(t.id) },
            )
        }
        when {
            library == null && phone == false -> item { Message("Your books", "Can't reach your phone right now. Books saved on the watch play without it.") }
            library == null -> item { Message("Your books", "Getting your books from the phone…") }
            else -> {
                fun section(title: String, key: String) {
                    val list = lib.filter { it.section == key }
                    if (list.isEmpty()) return
                    item { ListHeader { Text(title, color = InkSoft) } }
                    items(list, key = { "$key:" + it.id }) { b -> BookChip(b.title, sub(b), covers[b.id], onClick = { onBook(b.id) }) }
                }
                section("Continue listening", "progress")
                section("Up Next", "upnext")
                section("Recently added", "recent")
                item {
                    Chip(
                        onClick = onAll,
                        label = { Text("All books") },
                        secondaryLabel = { Text("${lib.size} on your phone") },
                        icon = { Icon(Icons.Rounded.LibraryBooks, null) },
                        colors = ChipDefaults.secondaryChipColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        item {
            Chip(
                onClick = onStorage,
                label = { Text("Storage") },
                secondaryLabel = { Text("${saved.size} saved · ${gb(WatchStore.freeBytes())} free") },
                icon = { Icon(Icons.Rounded.SdStorage, null) },
                colors = ChipDefaults.secondaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

private fun sub(b: LibraryBook): String = when {
    b.status == 2 -> "Finished"
    b.positionMs > 0 && b.durationMs > 0 -> "${(b.progress * 100).toInt()}% · ${b.author}"
    else -> b.author
}

private fun gb(bytes: Long) = if (bytes >= 1_000_000_000) "%.1f GB".format(bytes / 1e9) else "${bytes / 1_000_000} MB"

@Composable
private fun AllBooksScreen(link: PhoneLink, onBook: (String) -> Unit) {
    val library by link.library.collectAsState()
    val covers by link.covers.collectAsState()
    val list = library.orEmpty().sortedBy { it.title.lowercase().removePrefix("the ").removePrefix("a ") }
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(), horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("All books", color = InkSoft) } }
        items(list, key = { it.id }) { b -> BookChip(b.title, sub(b), covers[b.id], onClick = { onBook(b.id) }) }
    }
}

@Composable
private fun rememberFileCover(b: WatchBook): ImageBitmap? = remember(b.id) {
    runCatching { BitmapFactory.decodeFile(b.cover.path)?.asImageBitmap() }.getOrNull()
}

@Composable
private fun BookChip(title: String, subtitle: String, cover: ImageBitmap?, onClick: () -> Unit) {
    Chip(
        onClick = onClick,
        label = { Text(title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        secondaryLabel = { Text(subtitle, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        icon = {
            if (cover != null) {
                Image(cover, null, Modifier.size(ChipDefaults.LargeIconSize).clip(RoundedCornerShape(6.dp)), contentScale = ContentScale.Crop)
            } else {
                Box(Modifier.size(ChipDefaults.LargeIconSize).clip(RoundedCornerShape(6.dp)).background(Ember.copy(alpha = 0.5f)), contentAlignment = Alignment.Center) {
                    Text(title.take(1), color = Ink, fontSize = 14.sp)
                }
            }
        },
        colors = ChipDefaults.secondaryChipColors(),
        modifier = Modifier.fillMaxWidth(),
    )
}

// ---------- A book ----------

@Composable
private fun BookScreen(link: PhoneLink, id: String, onPlayWatch: () -> Unit, onPlayPhone: () -> Unit) {
    val context = LocalContext.current
    val library by link.library.collectAsState()
    val covers by link.covers.collectAsState()
    val saved by WatchStore.books.collectAsState()
    val places by WatchStore.places.collectAsState()
    val transfers by WatchDownloads.transfers.collectAsState()
    val onPhone = library?.firstOrNull { it.id == id }
    val onWatch = saved.firstOrNull { it.id == id }
    val transfer = transfers[id]
    val title = onPhone?.title ?: onWatch?.title ?: transfer?.title ?: ""
    val author = onPhone?.author ?: onWatch?.author ?: ""
    val cover = covers[id] ?: onWatch?.let { rememberFileCover(it) }
    var confirmRemove by remember { mutableStateOf(false) }
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(), horizontalAlignment = Alignment.CenterHorizontally) {
        item {
            if (cover != null) {
                Image(cover, null, Modifier.size(64.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
            } else {
                Icon(Icons.Rounded.LibraryBooks, null, Modifier.size(40.dp), tint = Ember)
            }
        }
        item { Text(title, color = Ink, fontSize = 15.sp, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 12.dp)) }
        if (author.isNotBlank()) item { Text(author, color = InkSoft, fontSize = 12.sp, textAlign = TextAlign.Center, maxLines = 1) }
        val place = places[id]
        val status = when {
            onWatch != null && place != null && onWatch.durationMs > 0 ->
                if (place.status == WatchStore.STATUS_FINISHED) "Finished" else "${place.positionMs * 100 / onWatch.durationMs}% · saved on the watch"
            onWatch != null -> "Saved on the watch"
            onPhone != null && onPhone.positionMs > 0 -> "${(onPhone.progress * 100).toInt()}% listened"
            else -> ""
        }
        if (status.isNotBlank()) item { Text(status, color = InkSoft, fontSize = 11.sp, textAlign = TextAlign.Center) }
        if (onWatch != null) {
            item {
                Chip(
                    onClick = onPlayWatch,
                    label = { Text("Play on the watch") },
                    icon = { Icon(Icons.Rounded.Watch, null) },
                    colors = ChipDefaults.primaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        if (onPhone != null) {
            item {
                Chip(
                    onClick = onPlayPhone,
                    label = { Text("Play on your phone") },
                    icon = { Icon(Icons.Rounded.PhoneAndroid, null) },
                    colors = if (onWatch == null) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        when {
            transfer != null && transfer.error == null -> item {
                Chip(
                    onClick = { WatchDownloads.cancel(context, id) },
                    label = { Text(if (transfer.total > 0) "Saving · ${(transfer.fraction * 100).toInt()}%" else "Waiting to save") },
                    secondaryLabel = { Text("Tap to stop") },
                    icon = {
                        CircularProgressIndicator(progress = transfer.fraction, modifier = Modifier.size(24.dp), indicatorColor = Ember, strokeWidth = 3.dp)
                    },
                    colors = ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            transfer != null && transfer.error != null -> {
                item { Text(transfer.error, color = InkSoft, fontSize = 11.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 10.dp)) }
                item {
                    Chip(
                        onClick = {
                            WatchDownloads.clearError(id)
                            WatchDownloads.add(context, id, title)
                        },
                        label = { Text("Try again") },
                        icon = { Icon(Icons.Rounded.Download, null) },
                        colors = ChipDefaults.secondaryChipColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            onWatch == null && onPhone != null -> item {
                Chip(
                    onClick = { WatchDownloads.add(context, id, title) },
                    label = { Text("Save to the watch") },
                    secondaryLabel = { Text("Listen without your phone") },
                    icon = { Icon(Icons.Rounded.Download, null) },
                    colors = ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            onWatch != null -> item {
                Chip(
                    onClick = {
                        if (confirmRemove) {
                            if (WatchPlayerService.now.value?.bookId == id) WatchPlayerService.instance?.stopSelf()
                            WatchStore.remove(id)
                            confirmRemove = false
                        } else {
                            confirmRemove = true
                        }
                    },
                    label = { Text(if (confirmRemove) "Tap again to remove" else "Remove from the watch") },
                    secondaryLabel = { Text(gb(onWatch.bytes)) },
                    icon = { Icon(Icons.Rounded.Delete, null) },
                    colors = ChipDefaults.secondaryChipColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

// ---------- Storage ----------

@Composable
private fun StorageScreen(onBook: (String) -> Unit) {
    val saved by WatchStore.books.collectAsState()
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(), horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("Storage", color = InkSoft) } }
        item {
            Text(
                "${gb(saved.sumOf { it.bytes })} of books · ${gb(WatchStore.freeBytes())} free",
                color = Ink, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 12.dp),
            )
        }
        if (saved.isEmpty()) item { Message("Nothing saved yet", "Open a book and tap Save to the watch.") }
        items(saved, key = { it.id }) { b -> BookChip(b.title, gb(b.bytes), rememberFileCover(b), onClick = { onBook(b.id) }) }
    }
}

// ---------- The watch's own player ----------

@Composable
private fun WatchPlayerScreen(onSleep: () -> Unit, onSpeed: () -> Unit, onChapters: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val now by WatchPlayerService.now.collectAsState()
    val haptics = LocalHapticFeedback.current
    var bookmarked by remember { mutableStateOf(false) }
    LaunchedEffect(bookmarked) {
        if (bookmarked) {
            delay(2_000)
            bookmarked = false
        }
    }
    var clock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000)
            clock = System.currentTimeMillis()
        }
    }
    val n = now
    val cover = remember(n?.bookId) { n?.bookId?.let { WatchStore.book(it) }?.let { runCatching { BitmapFactory.decodeFile(it.cover.path)?.asImageBitmap() }.getOrNull() } }
    fun cmd(block: (WatchPlayerService) -> Unit) = scope.launch { WatchPlayback.with(context, block) }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        cover?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alpha = 0.45f) }
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.55f), Color.Black.copy(alpha = 0.35f), Color.Black.copy(alpha = 0.75f)))))
        if (n == null) {
            Message("On the watch", "Open a saved book to play it here.")
        } else {
            Column(Modifier.fillMaxSize().padding(horizontal = 14.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Spacer(Modifier.height(16.dp))
                Text(n.title, color = Ink, fontSize = 15.sp, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 18.dp))
                val left = ((n.durationMs - n.positionMs) / n.speed).toLong().coerceAtLeast(0)
                val sub = listOfNotNull(n.chapter.takeIf { it.isNotBlank() }, "${hm(left)} left").joinToString(" · ")
                Text(sub, color = InkSoft, fontSize = 11.sp, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 22.dp))
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SkipButton(n.back, forward = false, enabled = true) {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        cmd { it.skip(false) }
                    }
                    Button(
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            cmd { it.toggle() }
                        },
                        modifier = Modifier.size(56.dp),
                        colors = ButtonDefaults.primaryButtonColors(),
                    ) {
                        Icon(if (n.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (n.playing) "Pause" else "Play", modifier = Modifier.size(30.dp))
                    }
                    SkipButton(n.forward, forward = true, enabled = true) {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        cmd { it.skip(true) }
                    }
                }
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    SmallRound(if (bookmarked) Icons.Rounded.Check else Icons.Rounded.BookmarkAdd, if (bookmarked) "Bookmarked" else "Bookmark", enabled = true, size = 34.dp) {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        cmd { it.bookmark() }
                        bookmarked = true
                    }
                    SmallRound(Icons.Rounded.List, "Chapters", enabled = n.chapterCount > 1, size = 34.dp, onClick = onChapters)
                    SmallRound(Icons.Rounded.Speed, "Speed", enabled = true, label = speedLabel(n.speed), size = 34.dp, onClick = onSpeed)
                    val sleepLabel = when {
                        n.sleepChapter -> "Ch."
                        n.sleepEndsAt > clock -> "${((n.sleepEndsAt - clock) / 60_000L) + 1}m"
                        else -> null
                    }
                    SmallRound(Icons.Rounded.Bedtime, "Sleep timer", enabled = true, highlighted = sleepLabel != null, label = sleepLabel, size = 34.dp, onClick = onSleep)
                }
            }
        }
    }
}

private fun speedLabel(s: Float): String = if (s == 1f) "1x" else ("%.2f".format(s).trimEnd('0').trimEnd('.') + "x")

private fun hm(ms: Long): String {
    val m = ms / 60_000
    return if (m >= 60) "${m / 60}h ${m % 60}m" else "${m}m"
}

@Composable
private fun WatchSleepPicker(onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val now by WatchPlayerService.now.collectAsState()
    val active = (now?.sleepEndsAt ?: 0L) > System.currentTimeMillis() || now?.sleepChapter == true
    val choices = buildList {
        add("15 minutes" to 15)
        add("30 minutes" to 30)
        add("45 minutes" to 45)
        add("1 hour" to 60)
        add("End of chapter" to -1)
        if (active) add("Turn off timer" to 0)
    }
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(), horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("Sleep timer", color = Ink) } }
        items(choices) { (label, minutes) ->
            Chip(
                onClick = {
                    scope.launch { WatchPlayback.with(context) { it.sleep(minutes) } }
                    onDone()
                },
                label = { Text(label) },
                colors = if (minutes == 0) ChipDefaults.secondaryChipColors() else ChipDefaults.primaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun SpeedPicker(onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val now by WatchPlayerService.now.collectAsState()
    val speeds = listOf(0.8f, 0.9f, 1f, 1.1f, 1.2f, 1.25f, 1.3f, 1.4f, 1.5f, 1.75f, 2f)
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(initialCenterItemIndex = 3), horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("Speed", color = Ink) } }
        items(speeds) { s ->
            val on = now?.speed == s
            Chip(
                onClick = {
                    scope.launch { WatchPlayback.with(context) { it.setSpeed(s) } }
                    onDone()
                },
                label = { Text(speedLabel(s)) },
                icon = { if (on) Icon(Icons.Rounded.Check, null) },
                colors = if (on) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun ChapterPicker(onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val now by WatchPlayerService.now.collectAsState()
    val chapters = now?.bookId?.let { WatchStore.book(it) }?.chapters.orEmpty()
    val current = now?.chapterIndex ?: 0
    ScalingLazyColumn(
        Modifier.fillMaxSize(),
        state = rememberScalingLazyListState(initialCenterItemIndex = (current + 1).coerceAtLeast(1)),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        item { ListHeader { Text("Chapters", color = Ink) } }
        items(chapters.size) { i ->
            val c = chapters[i]
            Chip(
                onClick = {
                    scope.launch { WatchPlayback.with(context) { it.jumpTo(c.startMs) } }
                    onDone()
                },
                label = { Text(c.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                secondaryLabel = { Text(hm(c.endMs - c.startMs)) },
                colors = if (i == current) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/** No earbuds connected: connect some, or play on the watch's speaker this time. */
@Composable
private fun SpeakerPrompt(onSpeaker: () -> Unit, onEarbuds: () -> Unit) {
    ScalingLazyColumn(Modifier.fillMaxSize(), state = rememberScalingLazyListState(), horizontalAlignment = Alignment.CenterHorizontally) {
        item { Icon(Icons.Rounded.Headphones, null, Modifier.size(32.dp), tint = Ember) }
        item { Text("No earbuds connected", color = Ink, fontSize = 15.sp, textAlign = TextAlign.Center) }
        item {
            Chip(
                onClick = onEarbuds,
                label = { Text("Connect earbuds") },
                icon = { Icon(Icons.Rounded.Headphones, null) },
                colors = ChipDefaults.primaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        item {
            Chip(
                onClick = onSpeaker,
                label = { Text("Use the watch speaker") },
                icon = { Icon(Icons.Rounded.VolumeUp, null) },
                colors = ChipDefaults.secondaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun NowPlayingScreen(link: PhoneLink, onSleep: () -> Unit) {
    val now by link.now.collectAsState()
    val cover by link.cover.collectAsState()
    val phone by link.phone.collectAsState()
    val haptics = LocalHapticFeedback.current
    var bookmarked by remember { mutableStateOf(false) }
    LaunchedEffect(bookmarked) {
        if (bookmarked) {
            delay(2_000)
            bookmarked = false
        }
    }
    var clock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000)
            clock = System.currentTimeMillis()
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        cover?.let {
            Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alpha = 0.45f)
        }
        Box(
            Modifier
                .fillMaxSize()
                .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.55f), Color.Black.copy(alpha = 0.35f), Color.Black.copy(alpha = 0.75f)))),
        )
        val n = now
        when {
            phone == false && n == null -> Message("Can't reach your phone", "Make sure it's nearby with Bluetooth on.")
            n == null -> Message("Ember", "Connecting to your phone…")
            else -> Column(
                Modifier.fillMaxSize().padding(horizontal = 14.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Spacer(Modifier.height(18.dp))
                Text(
                    n.title.ifBlank { "Nothing playing" },
                    color = Ink,
                    fontSize = 15.sp,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 18.dp),
                )
                val sub = when {
                    !n.hasMedia -> if (n.title.isNotBlank()) "Tap play to resume" else "Start a book on your phone"
                    n.chapter.isNotBlank() -> n.chapter
                    else -> n.author
                }
                Text(sub, color = InkSoft, fontSize = 12.sp, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 24.dp))
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SkipButton(n.backSec, forward = false, enabled = n.hasMedia) {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        link.send("back")
                    }
                    Button(
                        onClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            link.send("toggle")
                        },
                        modifier = Modifier.size(58.dp),
                        colors = ButtonDefaults.primaryButtonColors(),
                    ) {
                        Icon(
                            if (n.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            if (n.playing) "Pause" else "Play",
                            modifier = Modifier.size(32.dp),
                        )
                    }
                    SkipButton(n.forwardSec, forward = true, enabled = n.hasMedia) {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        link.send("forward")
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SmallRound(
                        if (bookmarked) Icons.Rounded.Check else Icons.Rounded.BookmarkAdd,
                        if (bookmarked) "Bookmarked" else "Bookmark",
                        enabled = n.hasMedia,
                    ) {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        link.send("bookmark")
                        bookmarked = true
                    }
                    val sleepLabel = when {
                        n.sleepChapter -> "Ch."
                        n.sleepEndsAt > clock -> "${((n.sleepEndsAt - clock) / 60_000L) + 1}m"
                        else -> null
                    }
                    SmallRound(Icons.Rounded.Bedtime, "Sleep timer", enabled = n.hasMedia, highlighted = sleepLabel != null, label = sleepLabel, onClick = onSleep)
                }
            }
        }
    }
}

@Composable
private fun Message(title: String, body: String) {
    Column(Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(title, color = Ink, fontSize = 16.sp, textAlign = TextAlign.Center)
        Spacer(Modifier.height(4.dp))
        Text(body, color = InkSoft, fontSize = 12.sp, textAlign = TextAlign.Center)
    }
}

@Composable
private fun SkipButton(seconds: Int, forward: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.size(44.dp),
        colors = ButtonDefaults.buttonColors(backgroundColor = Glass, contentColor = Ink),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                Icons.Rounded.Replay,
                if (forward) "Forward $seconds seconds" else "Back $seconds seconds",
                modifier = Modifier.size(30.dp).graphicsLayer { if (forward) scaleX = -1f },
            )
            Text("$seconds", fontSize = 8.sp, color = Ink, modifier = Modifier.padding(top = 3.dp))
        }
    }
}

@Composable
private fun SmallRound(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    enabled: Boolean,
    highlighted: Boolean = false,
    label: String? = null,
    size: Dp = 40.dp,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.size(size),
        colors = ButtonDefaults.buttonColors(backgroundColor = if (highlighted) Ember.copy(alpha = 0.45f) else Glass, contentColor = Ink),
    ) {
        if (label != null) {
            Text(label, fontSize = 11.sp, color = Ink)
        } else {
            Icon(icon, description, modifier = Modifier.size(20.dp))
        }
    }
}

/** Sleep timer choices, sent to the phone. */
@Composable
private fun SleepPicker(link: PhoneLink, onDone: () -> Unit) {
    val now by link.now.collectAsState()
    val active = (now?.sleepEndsAt ?: 0L) > System.currentTimeMillis() || now?.sleepChapter == true
    val state = rememberScalingLazyListState()
    val choices = buildList {
        add("15 minutes" to "15")
        add("30 minutes" to "30")
        add("45 minutes" to "45")
        add("1 hour" to "60")
        add("End of chapter" to "-1")
        if (active) add("Turn off timer" to "0")
    }
    ScalingLazyColumn(Modifier.fillMaxSize(), state = state, horizontalAlignment = Alignment.CenterHorizontally) {
        item { ListHeader { Text("Sleep timer", color = Ink) } }
        items(choices) { (label, arg) ->
            Chip(
                onClick = {
                    link.send("sleep", arg)
                    onDone()
                },
                label = { Text(label) },
                colors = if (arg == "0") ChipDefaults.secondaryChipColors() else ChipDefaults.primaryChipColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        item {
            Chip(onClick = onDone, label = { Text("Back") }, colors = ChipDefaults.secondaryChipColors(), modifier = Modifier.fillMaxWidth())
        }
    }
}
