package app.ember.data

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "books")
data class BookEntity(
    @PrimaryKey val id: String,
    val title: String,
    val author: String = "",
    val narrator: String = "",
    val series: String = "",
    val seriesIndex: Float? = null,
    val description: String = "",
    val coverPath: String? = null,
    val coverColor: Int? = null,
    val source: String = SOURCE_LOCAL,
    val sourceUri: String = "",
    val folderId: Long? = null,
    val durationMs: Long = 0,
    val positionMs: Long = 0,
    val status: Int = STATUS_NEW,
    val rating: Int = 0,
    val speed: Float = 1f,
    val addedAt: Long = System.currentTimeMillis(),
    val lastPlayedAt: Long = 0,
    val finishedAt: Long = 0,
    val externalApp: String = "",
    val externalLink: String = "",
    val userEdited: Boolean = false,
    /** A companion PDF (maps, extras): found next to the audio, or attached by hand. "" = removed by hand. */
    val pdfUri: String? = null,
    /** Its own trim silence and voice boost, instead of the app-wide switches. */
    @ColumnInfo(defaultValue = "0") val customEffects: Boolean = false,
    @ColumnInfo(defaultValue = "0") val trimSilence: Boolean = false,
    @ColumnInfo(defaultValue = "0") val voiceBoost: Boolean = false,
    /** Seconds skipped at the start / end of each file when playback moves on by itself (repeated intros and outros). */
    @ColumnInfo(defaultValue = "0") val skipIntroSec: Int = 0,
    @ColumnInfo(defaultValue = "0") val skipOutroSec: Int = 0,
    /** [KIND_AUDIO] (an audiobook, maybe with its ebook) or [KIND_EBOOK] (an ebook on its own: nothing to play). */
    @ColumnInfo(defaultValue = "0") val kind: Int = KIND_AUDIO,
    /**
     * The ebook: found beside the audio (or the book itself, for an ebook on its own), or attached by hand.
     * A content URI, or [LibraryScanner.DRIVE_EBOOK_PREFIX] + Drive id + "|" + file name. "" = removed by hand.
     */
    val ebookUri: String? = null,
    /** Where you are in the ebook (an EPUB CFI from the reader) and how far through it, 0 to 1. */
    @ColumnInfo(defaultValue = "") val readCfi: String = "",
    @ColumnInfo(defaultValue = "0") val readFraction: Float = 0f,
    @ColumnInfo(defaultValue = "0") val lastReadAt: Long = 0,
) {
    val isExternal: Boolean get() = source == SOURCE_EXTERNAL
    /** An ebook with no audio: it's read, never played. */
    val isEbookOnly: Boolean get() = kind == KIND_EBOOK
    /** Something to play here (not an ebook on its own, not a book in another app). */
    val isPlayable: Boolean get() = !isExternal && !isEbookOnly
    val hasEbook: Boolean get() = !ebookUri.isNullOrBlank()

    /** When you last listened to or read this book. */
    val lastUsedAt: Long get() = maxOf(lastPlayedAt, lastReadAt)
    /** The title without filler like ": A Novel" or "(Unabridged)", for covers, rows and players. */
    val displayTitle: String get() = app.ember.util.Names.shortTitle(title)
    val hasPdf: Boolean get() = !pdfUri.isNullOrBlank()

    val progress: Float
        get() = when {
            status == STATUS_FINISHED -> 1f
            durationMs <= 0 -> 0f
            else -> (positionMs.toFloat() / durationMs).coerceIn(0f, 1f)
        }

    val remainingMs: Long get() = (durationMs - positionMs).coerceAtLeast(0)

    companion object {
        const val SOURCE_LOCAL = "local"
        const val SOURCE_DRIVE = "drive"
        const val SOURCE_EXTERNAL = "external"

        const val KIND_AUDIO = 0
        const val KIND_EBOOK = 1

        /** Ebooks on their own keep reading progress as a fraction: positionMs / [EBOOK_SCALE] (so progress bars just work). */
        const val EBOOK_SCALE = 10_000L

        const val STATUS_NEW = 0
        const val STATUS_IN_PROGRESS = 1
        const val STATUS_FINISHED = 2

        /** External books store progress as a percentage: positionMs / 100. */
        const val EXTERNAL_SCALE = 100L
    }
}

/**
 * A book you merged by hand from several folders or files (CD1, CD2, ...). [mergedKey] is the
 * merged book's scan key; each row is one member's scan key, in play order. Rescans keep it.
 */
@Entity(tableName = "book_merges", primaryKeys = ["mergedKey", "idx"])
data class BookMergeEntity(
    val mergedKey: String,
    val idx: Int,
    val memberKey: String,
    /** The name and folder the merged book keeps (stored on every row; read from idx 0). */
    val title: String,
    val folderId: Long,
)

@Entity(tableName = "tracks", primaryKeys = ["bookId", "idx"])
data class TrackEntity(
    val bookId: String,
    val idx: Int,
    val uri: String,
    val title: String,
    val durationMs: Long,
)

@Entity(tableName = "chapters", primaryKeys = ["bookId", "idx"])
data class ChapterEntity(
    val bookId: String,
    val idx: Int,
    val title: String,
    val startMs: Long,
    val endMs: Long,
)

@Entity(tableName = "bookmarks")
data class BookmarkEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val bookId: String,
    val positionMs: Long,
    val note: String = "",
    val chapterTitle: String = "",
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "daily_listening")
data class DailyListeningEntity(
    @PrimaryKey val day: Long,
    val listenedMs: Long,
)

@Entity(tableName = "shelves")
data class ShelfEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "shelf_books", primaryKeys = ["shelfId", "bookId"])
data class ShelfBookEntity(
    val shelfId: Long,
    val bookId: String,
)

@Entity(tableName = "folders")
data class LibraryFolderEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val uri: String,
    val name: String,
    val lastScanAt: Long = 0,
)

/**
 * A saved moment: the stretch of audio just before you tapped Clip, with an optional note.
 * [mediaId] is a book id, or "episode:<id>" for a podcast episode.
 */
@Entity(tableName = "clips")
data class ClipEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val mediaId: String,
    val title: String,
    val subtitle: String = "",
    val startMs: Long,
    val endMs: Long,
    val note: String = "",
    val chapterTitle: String = "",
    val coverPath: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
) {
    val lengthMs: Long get() = (endMs - startMs).coerceAtLeast(0)
}

/**
 * One entry in a book's listening log: play, pause, a skip or a jump. [positionMs] is where
 * you were (for skips and jumps, where you were before), so any entry can take you back there.
 * [bookId] is a book id, or "episode:<id>" for a podcast episode.
 */
@Entity(tableName = "listen_log", indices = [Index("bookId")])
data class ListenEventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val bookId: String,
    val at: Long,
    val kind: Int,
    val positionMs: Long,
    /** For skips and jumps: where you ended up. */
    val toMs: Long = -1,
    val speed: Float = 1f,
    /** Why it paused: see the REASON_ constants. */
    val reason: Int = 0,
    /** For entries from another device (sync): its id for the entry, and which device. Empty for this device's own. */
    @ColumnInfo(defaultValue = "") val uid: String = "",
    @ColumnInfo(defaultValue = "") val device: String = "",
) {
    companion object {
        const val PLAY = 1
        const val PAUSE = 2
        const val SKIP = 3
        const val JUMP = 4

        const val REASON_NONE = 0
        const val REASON_SLEEP = 1
        const val REASON_UNPLUGGED = 2
        const val REASON_OTHER_APP = 3
        const val REASON_FINISHED = 4
        /** Paused by turning the phone face down, or played by turning it back up. */
        const val REASON_FLIPPED = 5
    }
}

/**
 * A highlight (with an optional note) or a bookmark in an ebook. [cfi] marks the place (an EPUB CFI,
 * as the reader gives it); [createdAt] identifies it across your devices (sync).
 */
@Entity(tableName = "ebook_notes", indices = [Index("bookId")])
data class EbookNoteEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val bookId: String,
    /** "highlight" or "bookmark". */
    val kind: String,
    val cfi: String,
    val text: String = "",
    /** yellow, green, blue, pink or underline. */
    val color: String = "",
    val note: String = "",
    val chapter: String = "",
    val fraction: Float = 0f,
    val createdAt: Long = System.currentTimeMillis(),
)
