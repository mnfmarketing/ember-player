package app.ember.ui.screens

import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoStories
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.ember.data.BookEntity
import app.ember.playback.PlaybackStatus
import app.ember.ui.MainViewModel
import app.ember.ui.components.BookCover
import app.ember.ui.theme.EmberColors
import kotlinx.coroutines.launch

/**
 * "Add an ebook": pick a file, Ember reads its title and author and looks for the audiobook it goes
 * with. Returns what starts it (opens the file picker).
 */
@Composable
fun rememberEbookAdder(vm: MainViewModel, onOpenBook: (String) -> Unit): () -> Unit {
    var pick by remember { mutableStateOf<MainViewModel.EbookPick?>(null) }
    var reading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            reading = true
            scope.launch {
                val p = vm.inspectEbook(uri)
                reading = false
                if (p == null) PlaybackStatus.notice.value = "Ember can't open that kind of file as an ebook" else pick = p
            }
        }
    }
    if (reading) {
        AlertDialog(
            onDismissRequest = {},
            confirmButton = {},
            title = { Text("Reading the ebook…") },
            text = { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator() } },
        )
    }
    pick?.let { p ->
        AddEbookSheet(
            vm, p,
            onDismiss = {
                vm.discardPick(p)
                pick = null
            },
            onAlone = {
                pick = null
                vm.addEbookAlone(p) { onOpenBook(it) }
            },
            onAttach = { bookId ->
                pick = null
                vm.attachPickedEbook(p, bookId)
                onOpenBook(bookId)
            },
        )
    }
    // Any file: Android doesn't know the types of many ebook formats (MOBI, AZW3, FB2…).
    return { launcher.launch(arrayOf("*/*")) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddEbookSheet(
    vm: MainViewModel,
    p: MainViewModel.EbookPick,
    onDismiss: () -> Unit,
    onAlone: () -> Unit,
    onAttach: (String) -> Unit,
) {
    var choosing by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val cover = remember(p) { p.info.cover?.let { runCatching { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }.getOrNull() } }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = EmberColors.Surface,
    ) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 20.dp)) {
            // The ebook
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (cover != null) {
                    Image(cover, null, Modifier.size(width = 52.dp, height = 72.dp).clip(RoundedCornerShape(6.dp)), contentScale = ContentScale.Crop)
                } else {
                    Box(Modifier.size(width = 52.dp, height = 72.dp).clip(RoundedCornerShape(6.dp)).background(EmberColors.SurfaceHigh), contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.AutoStories, null, tint = EmberColors.TextMuted)
                    }
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(p.title, style = MaterialTheme.typography.titleMedium, color = EmberColors.Text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (p.author.isNotBlank()) Text(p.author, style = MaterialTheme.typography.bodyMedium, color = EmberColors.TextMuted, maxLines = 1)
                    Text(p.format, style = MaterialTheme.typography.labelSmall, color = EmberColors.TextFaint)
                }
            }
            Spacer(Modifier.height16())

            if (choosing) {
                Text("Which audiobook does it go with?", style = MaterialTheme.typography.titleSmall, color = EmberColors.Text)
                Spacer(Modifier.padding(top = 8.dp))
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { Text("Search your audiobooks") },
                    leadingIcon = { Icon(Icons.Rounded.Search, null) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                val list = remember(query) { vm.audiobooksMatching(query) }
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 380.dp).padding(top = 8.dp)) {
                    items(list, key = { it.id }) { b -> AudiobookRow(b) { onAttach(b.id) } }
                }
                TextButton(onClick = { choosing = false }) { Text("Back") }
            } else if (p.matches.isNotEmpty()) {
                Text(
                    if (p.matches.size == 1) "This looks like the ebook of" else "This looks like the ebook of one of these",
                    style = MaterialTheme.typography.titleSmall,
                    color = EmberColors.Text,
                )
                Spacer(Modifier.padding(top = 6.dp))
                p.matches.forEach { b -> AudiobookRow(b, highlighted = true) { onAttach(b.id) } }
                Text(
                    "Tap the audiobook to add the ebook to it: you'll get a Read button on that book.",
                    style = MaterialTheme.typography.bodySmall,
                    color = EmberColors.TextMuted,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(onClick = onAlone, modifier = Modifier.weight(1f)) { Text("Keep it as its own book") }
                }
                TextButton(onClick = { choosing = true }) { Text("Choose another audiobook…") }
            } else {
                Text(
                    "It doesn't match an audiobook in your library.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = EmberColors.TextMuted,
                )
                Spacer(Modifier.padding(top = 12.dp))
                Button(onClick = onAlone, modifier = Modifier.fillMaxWidth()) { Text("Add as its own book") }
                OutlinedButton(onClick = { choosing = true }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text("Attach to an audiobook…") }
            }
        }
    }
}

private fun Modifier.height16() = this.padding(top = 16.dp)

@Composable
private fun AudiobookRow(b: BookEntity, highlighted: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (highlighted) EmberColors.SurfaceHigh else androidx.compose.ui.graphics.Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BookCover(b, Modifier.size(44.dp), corner = 6.dp, showBadge = false)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(b.title, style = MaterialTheme.typography.bodyLarge, color = EmberColors.Text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val sub = listOfNotNull(b.author.takeIf { it.isNotBlank() }, if (b.hasEbook) "has an ebook (this replaces it)" else null).joinToString(" · ")
            if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = EmberColors.TextMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(Icons.Rounded.ChevronRight, null, tint = EmberColors.TextFaint)
    }
}
