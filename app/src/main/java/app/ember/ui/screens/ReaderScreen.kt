package app.ember.ui.screens

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import app.ember.ui.MainViewModel
import app.ember.ui.theme.EmberColors
import org.json.JSONObject
import java.io.File

/**
 * The ebook reader. Pages are drawn by Ember's reader (reader/ in the repo, the same one the iPhone and
 * web versions use), served from inside the app: nothing is loaded from the internet.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ReaderScreen(
    vm: MainViewModel,
    bookId: String,
    at: String = "",
    onBack: () -> Unit,
    /** The reader's bars showed or hid (a tap in the middle of the page); the player follows them. */
    onBars: (Boolean) -> Unit = {},
    /** How much of the bottom the player covers while it shows, so the reader's own bar sits above it. */
    bottomCover: androidx.compose.ui.unit.Dp = 0.dp,
) {
    val context = LocalContext.current
    var file by remember { mutableStateOf<File?>(null) }
    var config by remember { mutableStateOf<String?>(null) }
    var progress by remember { mutableStateOf(-1f) }
    var problem by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }
    var pageBg by remember { mutableStateOf<Int?>(null) }
    var pageDark by remember { mutableStateOf<Boolean?>(null) }
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val accent = String.format("#%06X", 0xFFFFFF and MaterialTheme.colorScheme.primary.toArgb())

    // Get the book onto the phone (Drive books download once and are kept).
    LaunchedEffect(bookId, attempt) {
        problem = null
        val r = vm.ebookFileFor(bookId) { done -> progress = done }
        val f = r.file
        if (f != null) {
            config = vm.readerConfig(bookId, "https://appassets.androidplatform.net/book/" + Uri.encode(f.name), f.name, dark, accent, at)
        }
        file = f
        problem = r.problem ?: if (f != null && config == null) "This book isn't in your library any more." else null
        progress = -1f
    }

    val activity = context as? Activity
    // The status bar's icons follow the page (dark icons on a light or sepia page).
    val iconsDark = !(pageDark ?: dark)
    DisposableEffect(iconsDark) {
        val w = activity?.window
        val c = w?.let { WindowInsetsControllerCompat(it, it.decorView) }
        val before = c?.isAppearanceLightStatusBars
        c?.isAppearanceLightStatusBars = iconsDark
        c?.isAppearanceLightNavigationBars = iconsDark
        onDispose {
            if (c != null && before != null) {
                c.isAppearanceLightStatusBars = before
                c.isAppearanceLightNavigationBars = before
            }
        }
    }
    // Back closes the reader's open panel first, then the book.
    var web by remember { mutableStateOf<WebView?>(null) }
    BackHandler {
        val w = web
        if (w == null) onBack() else w.evaluateJavascript("window.emberReader ? window.emberReader.back() : false") { r -> if (r != "true") onBack() }
    }

    // Lift the reader's bottom bar and panels above the player while it shows.
    val coverNow by androidx.compose.runtime.rememberUpdatedState(bottomCover)
    LaunchedEffect(web, bottomCover) {
        web?.evaluateJavascript("document.documentElement.style.setProperty('--host-bottom','${bottomCover.value}px')", null)
    }

    val bg = Color(pageBg ?: if (dark) 0xFF1B1B1D.toInt() else 0xFFFBFAF7.toInt())
    Box(Modifier.fillMaxSize().background(bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
        val f = file
        when {
            problem != null -> Column(
                Modifier.align(Alignment.Center).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("This book can't be opened", style = MaterialTheme.typography.titleLarge, color = EmberColors.Text)
                Text(problem!!, color = EmberColors.TextMuted, textAlign = TextAlign.Center)
                Button(onClick = { attempt++ }) { Text("Try again") }
                TextButton(onClick = onBack) { Text("Close") }
            }
            f == null -> Column(
                Modifier.align(Alignment.Center).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (progress >= 0f) {
                    Text("Getting the book from Google Drive", color = EmberColors.TextMuted)
                    LinearProgressIndicator(progress = { progress }, modifier = Modifier.width(220.dp))
                } else {
                    CircularProgressIndicator()
                }
            }
            config != null -> {
                val bridge = remember(bookId) {
                    ReaderBridge(
                        onMessage = { msg ->
                            when (msg.optString("type")) {
                                "close" -> onBack()
                                "bars" -> onBars(msg.optBoolean("shown"))
                                "relocate" -> vm.saveReadPlace(bookId, msg.optString("cfi"), msg.optDouble("fraction", 0.0).toFloat())
                                "annotations" -> vm.saveEbookNotes(bookId, msg.optJSONArray("annotations"))
                                "prefs" -> vm.setReaderPrefs(msg.optJSONObject("prefs")?.toString() ?: "")
                                "info" -> vm.learnFromEbook(bookId, msg)
                                "share" -> {
                                    val text = buildString {
                                        append("“").append(msg.optString("text").trim()).append("”")
                                        val t = msg.optString("title")
                                        if (t.isNotBlank()) append("\n— ").append(t)
                                        val a = msg.optString("author")
                                        if (a.isNotBlank()) append(", ").append(a)
                                        val n = msg.optString("note")
                                        if (n.isNotBlank()) append("\n\n").append(n)
                                    }
                                    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Share").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                                }
                                "link" -> runCatching {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(msg.optString("url"))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                                }
                                "theme" -> {
                                    pageBg = runCatching { android.graphics.Color.parseColor(msg.optString("bg")) }.getOrNull()
                                    pageDark = msg.optBoolean("dark")
                                }
                                "error" -> if (msg.optBoolean("old")) {
                                    problem = "The reader needs a newer Android System WebView. Update it (or Chrome) from the Play Store, then try again."
                                }
                            }
                        },
                    )
                }
                val openCall = "window.emberReader && window.emberReader.open($config)"
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        val assets = WebViewAssetLoader.AssetsPathHandler(ctx)
                        val loader = WebViewAssetLoader.Builder()
                            // Scripts must be served as JavaScript (module scripts are refused otherwise).
                            .addPathHandler("/assets/") { path -> assets.handle(path)?.also { r -> mimeFor(path)?.let { r.mimeType = it } } }
                            .addPathHandler("/book/") { _ ->
                                runCatching { WebResourceResponse("application/octet-stream", null, f.inputStream()) }.getOrNull()
                            }
                            .build()
                        WebView(ctx).apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.mediaPlaybackRequiresUserGesture = true
                            setBackgroundColor(android.graphics.Color.TRANSPARENT)
                            addJavascriptInterface(bridge, "EmberHost")
                            bridge.onReady = { post { evaluateJavascript("document.documentElement.style.setProperty('--host-bottom','${coverNow.value}px');$openCall", null) } }
                            webViewClient = object : WebViewClient() {
                                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                                    loader.shouldInterceptRequest(request.url)

                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                    // The reader shows each chapter in a frame of its own (blob: and about: addresses): those stay.
                                    // Only a link you tap that leaves the book opens in the browser.
                                    val u = request.url
                                    if (!request.isForMainFrame) return false
                                    if (u.host == "appassets.androidplatform.net" || u.scheme !in setOf("http", "https", "mailto")) return false
                                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                                    return true
                                }
                            }
                            loadUrl("https://appassets.androidplatform.net/assets/reader/index.html")
                            web = this
                        }
                    },
                    update = { w -> w.evaluateJavascript("window.emberReader && window.emberReader.setDark($dark)", null) },
                    onRelease = { w ->
                        if (web === w) web = null
                        w.removeJavascriptInterface("EmberHost")
                        w.destroy()
                    },
                )
            }
        }
    }
}

private fun mimeFor(path: String): String? = when (path.substringAfterLast('.').lowercase()) {
    "js", "mjs" -> "text/javascript"
    "css" -> "text/css"
    "html" -> "text/html"
    "json" -> "application/json"
    "wasm" -> "application/wasm"
    "svg" -> "image/svg+xml"
    else -> null
}

/** Messages from the reader page (it runs JavaScript; this hands them to the screen on the main thread). */
private class ReaderBridge(private val onMessage: (JSONObject) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    var onReady: () -> Unit = {}

    @JavascriptInterface
    fun postMessage(json: String) {
        val msg = runCatching { JSONObject(json) }.getOrNull() ?: return
        main.post {
            if (msg.optString("type") == "ready") onReady() else onMessage(msg)
        }
    }
}
