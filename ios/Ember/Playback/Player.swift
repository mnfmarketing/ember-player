import Foundation
import AVFoundation
import MediaPlayer
import Observation
import UIKit

/// Plays books (one or many files, one timeline) and podcast episodes. Saves your place, keeps the
/// listening log and stats, and answers the lock screen, Control Center and headphone buttons.
@MainActor
@Observable
final class Player {

    struct Loaded {
        var id: String
        var isEpisode: Bool
        var title: String
        var subtitle: String
        var coverFile: String?
        var color: Int?
        var urls: [URL]
        var durations: [Int64]
        var offsets: [Int64]
        var chapters: [Chapter]
        var durationMs: Int64
    }

    struct Jump: Equatable {
        var bookID: String
        var fromMs: Int64
        var toMs: Int64
        var stamp = Date()
    }

    private(set) var loaded: Loaded?
    private(set) var isPlaying = false
    private(set) var positionMs: Int64 = 0
    private(set) var speed: Double = 1
    private(set) var buffering = false
    /// A big move (the scrubber, a chapter): the app offers to go back.
    var lastJump: Jump?
    /// One-off messages ("Up Next: …", "Went back 30s since you paused").
    var notice: String?
    /// A book played to its end.
    var finished: String?

    let sleep = SleepTimer()
    /// Opens a book that's only an ebook in the reader (set by the app).
    @ObservationIgnored var onRead: ((String) -> Void)?
    let sound = SoundFX()
    let flip = FlipDetector()
    private let av = AVPlayer()
    /// The current item already has the sound tap.
    @ObservationIgnored private var tapped = false
    /// Trim silence: playing a quiet stretch faster right now.
    @ObservationIgnored private var hurrying = false
    @ObservationIgnored private var flipPausedAt: Date?
    @ObservationIgnored private var trimTimer: Timer?
    @ObservationIgnored private var index = 0
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var lastTick: Date?
    @ObservationIgnored private var listenAccumMs: Int64 = 0
    @ObservationIgnored private var ticks = 0
    @ObservationIgnored private var quietSeek = false
    @ObservationIgnored private var observers: [NSObjectProtocol] = []

    private let library: Library
    private let settings: Settings
    @ObservationIgnored var podcasts: PodcastStore?
    /// Called when your place changes in a way your other devices should hear about soon.
    @ObservationIgnored var onSyncWorthy: ((String) -> Void)?

    /// The one player, for settings that change how it talks to iOS.
    nonisolated(unsafe) static weak var shared: Player?

    init(library: Library, settings: Settings) {
        defer { Player.shared = self }
        self.library = library
        self.settings = settings
        av.automaticallyWaitsToMinimizeStalling = true
        timeObserver = av.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 2), queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] n in
            let item = n.object as? AVPlayerItem
            MainActor.assumeIsolated { self?.itemEnded(item) }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let info = n.userInfo
            MainActor.assumeIsolated { self?.interrupted(info) }
        })
        observers.append(nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] n in
            let info = n.userInfo
            MainActor.assumeIsolated { self?.routeChanged(info) }
        })
        observers.append(nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.saveProgress() }
        })
        sleep.onExpire = { [weak self] in self?.sleepExpired() }
        flip.onDown = { [weak self] in
            guard let self, self.isPlaying else { return }
            self.pause(reason: ListenEvent.reasonFlipped)
            self.flipPausedAt = Date()
            self.updateFlip()
        }
        flip.onUp = { [weak self] in
            guard let self, let t = self.flipPausedAt else { return }
            self.flipPausedAt = nil
            if !self.isPlaying, Date().timeIntervalSince(t) < 30 * 60 { self.resume() }
            self.updateFlip()
        }
        trimTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.trimCheck() }
        }
        setUpRemoteCommands()
        soundChanged()
    }

    // MARK: Loading

    /// Loads a book at its saved place (and plays it unless `play` is false).
    func playBook(_ id: String, play: Bool = true) {
        if softFinishedID == id, loaded?.id != id { softFinishedID = nil }
        if loaded?.id == id {
            if play { resume() }
            return
        }
        guard let b = library.book(id), !b.isExternal else { return }
        if b.isEbookOnly {
            onRead?(id)
            return
        }
        let tracks = library.tracks(id)
        guard !tracks.isEmpty else { return }
        saveProgress()
        var urls: [URL] = []
        for t in tracks {
            guard let u = library.fileURL(book: b, track: t) else {
                notice = "Ember can't find this book's files. Its folder may have moved."
                return
            }
            urls.append(u)
        }
        var offsets: [Int64] = []
        var acc: Int64 = 0
        for t in tracks {
            offsets.append(acc)
            acc += t.durationMs
        }
        // (A book with no known length keeps its place.)
        let restart = b.status == Book.statusFinished || (b.durationMs > 0 && b.positionMs >= b.durationMs - 1000)
        var start = restart ? 0 : b.positionMs
        let intro = Int64(b.skipIntroSec) * 1000
        if start == 0, intro > 0, tracks[0].durationMs == 0 || tracks[0].durationMs >= intro + 10_000 { start = intro }
        loaded = Loaded(id: id, isEpisode: false, title: b.displayTitle, subtitle: b.author, coverFile: b.coverFile, color: b.coverColor,
                        urls: urls, durations: tracks.map(\.durationMs), offsets: offsets, chapters: library.chapters(id), durationMs: acc)
        speed = b.speed
        settings.lastBookID = id
        settings.upNext.removeAll { $0 == id }
        if restart { library.setProgress(id, positionMs: 0) }
        load(at: start)
        if play { resume() }
        updateNowPlaying()
    }

    func playEpisode(_ ep: Episode, play: Bool = true) {
        let key = "episode:" + ep.id
        if loaded?.id == key {
            if play { resume() }
            return
        }
        saveProgress()
        let show = podcasts?.podcast(ep.podcastID)
        let url: URL
        if let f = ep.downloadFile, let local = PodcastStore.downloadURL(f), FileManager.default.fileExists(atPath: local.path) {
            url = local
        } else if let remote = URL(string: ep.audioURL) {
            url = remote
        } else { return }
        loaded = Loaded(id: key, isEpisode: true, title: ep.title, subtitle: show?.title ?? "", coverFile: show?.artworkFile, color: show?.color,
                        urls: [url], durations: [ep.durationMs], offsets: [0], chapters: [], durationMs: ep.durationMs)
        speed = show?.speed ?? 1
        settings.lastBookID = key
        let start = ep.played ? 0 : ep.positionMs
        load(at: start)
        if play { resume() }
        updateNowPlaying()
    }

    /// Opens the last book or episode (paused) when the app starts.
    func restoreLast() {
        guard loaded == nil, let id = settings.lastBookID else { return }
        if id.hasPrefix("episode:") {
            if let ep = podcasts?.episode(String(id.dropFirst(8))) { playEpisode(ep, play: false) }
        } else {
            playBook(id, play: false)
        }
    }

    private func load(at global: Int64) {
        guard let l = loaded else { return }
        var idx = 0
        for (i, o) in l.offsets.enumerated() where o <= global { idx = i }
        index = idx
        if casting, let c = castLink {
            c.load(l, index: idx, atMs: max(global - l.offsets[idx], 0), rate: speed, play: isPlaying)
            positionMs = global
            return
        }
        let item = AVPlayerItem(asset: DriveStream.asset(l.urls[idx]))
        item.audioTimePitchAlgorithm = .spectral
        av.replaceCurrentItem(with: item)
        tapped = false
        hurrying = false
        soundChanged()
        let inTrack = max(global - l.offsets[idx], 0)
        quietSeek = true
        av.seek(to: CMTime(value: inTrack, timescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero)
        positionMs = global
    }

    // MARK: Controls

    func resume() {
        guard loaded != nil else { return }
        if casting {
            smartRewind()
            castLink?.play()
        } else {
            if av.currentItem == nil { load(at: positionMs) }
            activateSession()
            smartRewind()
            av.volume = 1
            hurrying = false
            av.playImmediately(atRate: Float(speed))
        }
        isPlaying = true
        bedtime()
        updateFlip()
        onSyncWorthy?("play")
        lastTick = Date()
        log(.play, at: positionMs)
        UserDefaults.standard.removeObject(forKey: "pausedAt")
        updateNowPlaying()
    }

    func pause(reason: Int = ListenEvent.reasonNone, awakeMs: Int64 = -1) {
        guard isPlaying else { return }
        captureListening()
        flushListening()
        if casting { castLink?.pause() } else { av.pause() }
        isPlaying = false
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "pausedAt")
        log(.pause, at: positionMs, reason: reason, to: awakeMs)
        saveProgress()
        onSyncWorthy?("pause")
        updateNowPlaying()
        updateFlip()
    }

    func toggle() {
        rangeEnd = nil
        isPlaying ? pause() : resume()
    }

    func skip(seconds: Int) {
        seek(to: positionMs + Int64(seconds) * 1000)
    }

    func seek(to global: Int64, logged: Bool = true) {
        guard let l = loaded else { return }
        let target = l.durationMs > 0 ? min(max(global, 0), max(l.durationMs - 500, 0)) : max(global, 0)
        let from = positionMs
        var idx = 0
        for (i, o) in l.offsets.enumerated() where o <= target { idx = i }
        if idx != index {
            let wasPlaying = isPlaying
            load(at: target)
            if wasPlaying, !casting { av.playImmediately(atRate: Float(speed)) }
        } else if casting {
            castLink?.seek(fileMs: target - l.offsets[idx])
        } else {
            av.seek(to: CMTime(value: target - l.offsets[idx], timescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero)
        }
        positionMs = target
        if logged { moved(from: from, to: target) }
        saveProgress()
        updateNowPlaying()
    }

    func setSpeed(_ s: Double) {
        speed = min(max(s, 0.5), 3.5)
        hurrying = false
        if casting { castLink?.setRate(speed) } else if isPlaying { av.rate = Float(speed) }
        if let l = loaded {
            if l.isEpisode {
                if let ep = podcasts?.episode(String(l.id.dropFirst(8))), let show = podcasts?.podcast(ep.podcastID) { show.speed = speed }
            } else if let b = library.book(l.id) {
                b.speed = speed
            }
            try? library.context.save()
        }
        updateNowPlaying()
    }

    var chapterIndex: Int {
        guard let l = loaded, !l.chapters.isEmpty else { return 0 }
        return l.chapters.lastIndex { $0.startMs <= positionMs } ?? 0
    }

    var chapter: Chapter? { loaded?.chapters.indices.contains(chapterIndex) == true ? loaded!.chapters[chapterIndex] : nil }

    var chapterStart: Int64 { chapter?.startMs ?? 0 }
    var chapterEnd: Int64 {
        if let c = chapter, c.endMs > c.startMs { return c.endMs }
        return loaded?.durationMs ?? 0
    }

    func nextChapter() {
        guard let l = loaded, chapterIndex + 1 < l.chapters.count else { return }
        seek(to: l.chapters[chapterIndex + 1].startMs)
    }

    func previousChapter() {
        guard let l = loaded, !l.chapters.isEmpty else { return seek(to: 0) }
        let i = chapterIndex
        // More than 3 seconds into a chapter: back to its start.
        if positionMs - l.chapters[i].startMs > 3000 || i == 0 { seek(to: l.chapters[i].startMs) } else { seek(to: l.chapters[i - 1].startMs) }
    }

    func goTo(chapter i: Int) {
        guard let l = loaded, l.chapters.indices.contains(i) else { return }
        seek(to: l.chapters[i].startMs)
    }

    /// Plays a stretch (a clip) and stops at its end.
    func playRange(mediaID: String, startMs: Int64, endMs: Int64) {
        if loaded?.id != mediaID {
            if mediaID.hasPrefix("episode:") {
                guard let ep = podcasts?.episode(String(mediaID.dropFirst(8))) else { return }
                playEpisode(ep, play: false)
            } else {
                playBook(mediaID, play: false)
            }
        }
        guard loaded?.id == mediaID else { return }
        seek(to: startMs)
        rangeEnd = endMs
        resume()
    }

    /// Where a clip being played stops.
    @ObservationIgnored private var rangeEnd: Int64?

    /// The clip you'd get now: the last stretch you heard.
    func clipRange(seconds: Int) -> (Int64, Int64) {
        let end = positionMs
        return (max(end - Int64(seconds) * 1000, 0), end)
    }

    /// After you edit the chapters of what's playing.
    func reloadChapters() {
        guard var l = loaded, !l.isEpisode else { return }
        l.chapters = library.chapters(l.id)
        loaded = l
        updateNowPlaying()
    }

    func bookmarkHere() {
        guard let l = loaded, !l.isEpisode else { return }
        library.addBookmark(l.id, positionMs: positionMs, chapterTitle: chapter?.title ?? "")
        notice = "Bookmarked at \(Fmt.clock(positionMs))"
        onSyncWorthy?("bookmark")
    }

    // MARK: Time passing

    private func tick() {
        guard let l = loaded else { return }
        if casting {
            if let ms = castLink?.fileMs { positionMs = l.offsets[index] + ms }
            buffering = false
        } else {
            let t = av.currentTime()
            if t.isValid, t.seconds.isFinite {
                positionMs = l.offsets[index] + Int64(t.seconds * 1000)
            }
            buffering = av.timeControlStatus == .waitingToPlayAtSpecifiedRate
        }
        guard isPlaying else { return }
        captureListening()
        ticks += 1
        if ticks % 10 == 0 { saveProgress() }
        if ticks % 600 == 0 { onSyncWorthy?("playing") }
        if listenAccumMs >= 15_000 { flushListening() }
        if ticks % 2 == 0 { updateNowPlaying(elapsedOnly: true) }
        sleep.tick(positionMs: positionMs, chapterEnd: chapterEnd)
        if let e = rangeEnd, positionMs >= e {
            rangeEnd = nil
            pause()
        }
        fade()
        outroWatch()
    }

    // MARK: Sound, fading, bedtime, flip

    /// The sound in force for what's playing: a book's or show's own, or yours. Call after any change.
    func soundChanged() {
        var trim = settings.trimSilence, boost = settings.voiceBoost
        if let l = loaded {
            if l.isEpisode {
                if let ep = podcasts?.episode(String(l.id.dropFirst(8))), let show = podcasts?.podcast(ep.podcastID), show.customEffects {
                    trim = show.trimSilence
                    boost = show.voiceBoost
                }
            } else if let b = library.book(l.id), b.customEffects {
                trim = b.trimSilence
                boost = b.voiceBoost
            }
        }
        sound.set(eq: settings.eqOn, gains: SoundPresets.gains(settings), boost: boost, trim: trim, level: settings.levelLoudness)
        if sound.anyOn, !tapped, let item = av.currentItem {
            tapped = true
            sound.attach(item)
        }
        if !trim, hurrying {
            hurrying = false
            if isPlaying { av.rate = Float(speed) }
        }
    }

    /// Trim silence: quiet stretches play at a faster rate (iOS can't cut them out of the stream).
    private func trimCheck() {
        guard isPlaying, sound.trimming, !casting else { return }
        let quiet = sound.silent
        if quiet != hurrying {
            hurrying = quiet
            av.rate = Float(quiet ? min(speed * 2.5, 4) : speed)
        }
        if hurrying {
            let fast = min(speed * 2.5, 4)
            let saved = 0.1 * (fast / speed - 1) * 1000
            UserDefaults.standard.set(UserDefaults.standard.double(forKey: "trimSavedMs") + saved, forKey: "trimSavedMs")
        }
    }

    /// The sleep timer's last ten seconds get quieter.
    private func fade() {
        guard !casting else { return }
        var vol: Float = 1
        if settings.sleepFade, let left = sleep.secondsLeft(positionMs: positionMs, speed: speed), left < 10 {
            vol = Float(min(max(left, 0) / 10, 1))
        }
        if av.volume != vol { av.volume = vol }
    }

    /// Bedtime: pressing play in the evening window sets the sleep timer (unless you just turned it off).
    private func bedtime() {
        guard settings.isBedtime(), !sleep.isOn, loaded != nil else { return }
        if let c = sleep.cancelledAt, Date().timeIntervalSince(c) < 2 * 3600 { return }
        let m = settings.bedtimeTimerMin
        sleep.start(minutes: m, positionMs: positionMs)
        notice = "Bedtime: sleep timer set for \(m) min"
    }

    /// Flip to pause watches the phone only while it matters.
    func updateFlip() {
        if settings.flipToPause, isPlaying || flipPausedAt != nil { flip.start() } else { flip.stop() }
    }

    /// Casting to a Chromecast: the phone's player stands aside.
    var casting: Bool { castLink?.active == true }
    @ObservationIgnored weak var castLink: CastLink?

    private func captureListening() {
        let now = Date()
        if let last = lastTick, isPlaying {
            let ms = Int64(now.timeIntervalSince(last) * 1000)
            if ms > 0, ms < 5_000 { listenAccumMs += ms }
        }
        lastTick = now
    }

    private func flushListening() {
        let ms = listenAccumMs
        listenAccumMs = 0
        // Podcasts don't count toward your book stats.
        guard ms > 0, loaded?.isEpisode == false else { return }
        library.addListening(ms)
    }

    func saveProgress() {
        guard let l = loaded else { return }
        if l.isEpisode {
            if let ep = podcasts?.episode(String(l.id.dropFirst(8))) {
                ep.positionMs = positionMs
                ep.lastPlayedAt = Clock.now
                if ep.durationMs == 0, let d = av.currentItem?.duration, d.isNumeric { ep.durationMs = Int64(d.seconds * 1000) }
                try? library.context.save()
            }
        } else {
            if softFinishedID == l.id { return }
            let within = Int64(settings.finishWithinSec) * 1000
            // Near the end, the next Drive book in the series downloads so it's ready offline.
            if l.durationMs - positionMs <= 45 * 60_000, settings.autoGetNext, !nextFetched.contains(l.id) {
                nextFetched.insert(l.id)
                if let b = library.book(l.id), let next = nextInSeries(b), next.source == Book.sourceDrive, library.isDownloaded(next.id) == false {
                    Task { await library.download(next.id) }
                }
            }
            // Close enough to the end (credits, a preview of the next book): finished now, still playing.
            if within > 0, l.durationMs > within * 3, positionMs >= l.durationMs - within, isPlaying, let b = library.book(l.id) {
                softFinishedID = l.id
                b.status = Book.statusFinished
                b.finishedAt = Clock.now
                b.lastPlayedAt = Clock.now
                b.positionMs = b.durationMs
                library.changed()
                finished = b.id
                onSyncWorthy?("finished")
                return
            }
            library.setProgress(l.id, positionMs: positionMs)
        }
    }

    /// The book this session already counted as finished near its end.
    @ObservationIgnored private var softFinishedID: String?
    /// Books whose sequel this session already asked to download.
    @ObservationIgnored private var nextFetched: Set<String> = []

    /// The end of each file skips the book's repeated outro.
    private func outroWatch() {
        guard let l = loaded, !l.isEpisode, let b = library.book(l.id), b.skipOutroSec > 0, index + 1 < l.urls.count else { return }
        let end = l.offsets[index] + l.durations[index]
        if l.durations[index] > Int64(b.skipOutroSec) * 1000 + 10_000, positionMs >= end - Int64(b.skipOutroSec) * 1000 {
            advanceFile()
        }
    }

    private func itemEnded(_ item: AVPlayerItem?) {
        guard item === av.currentItem, !casting else { return }
        fileEnded()
    }

    private func fileEnded() {
        guard let l = loaded else { return }
        if index + 1 < l.urls.count {
            advanceFile()
        } else {
            bookEnded()
        }
    }

    /// The next file starts by itself (after the book's repeated intro).
    private func advanceFile() {
        guard let l = loaded else { return }
        index += 1
        var start = l.offsets[index]
        if !l.isEpisode, let b = library.book(l.id), b.skipIntroSec > 0, l.durations[index] >= Int64(b.skipIntroSec) * 1000 + 10_000 {
            start += Int64(b.skipIntroSec) * 1000
        }
        load(at: start)
        if isPlaying, !casting { av.playImmediately(atRate: Float(speed)) }
    }

    // MARK: Chromecast

    /// A Chromecast connected: what's loaded moves there, playing if it was.
    func castStarted() {
        guard loaded != nil else { return }
        av.pause()
        hurrying = false
        load(at: positionMs)
        updateNowPlaying()
    }

    /// Casting stopped: back on the phone, paused where the Chromecast was.
    func castEnded(fileMs: Int64?) {
        guard let l = loaded else { return }
        if let ms = fileMs { positionMs = l.offsets[index] + ms }
        if isPlaying {
            captureListening()
            flushListening()
            isPlaying = false
            log(.pause, at: positionMs)
        }
        saveProgress()
        load(at: positionMs)
        updateNowPlaying()
    }

    func castItemEnded() { fileEnded() }

    private func bookEnded() {
        guard let l = loaded else { return }
        captureListening()
        flushListening()
        isPlaying = false
        log(.pause, at: l.durationMs, reason: ListenEvent.reasonFinished)
        if l.isEpisode {
            if let ep = podcasts?.episode(String(l.id.dropFirst(8))) {
                podcasts?.setPlayed(ep, true)
                if let next = podcasts?.queue().first, let nextEp = podcasts?.episode(next.episodeID) {
                    loaded = nil
                    playEpisode(nextEp)
                }
            }
            return
        }
        if let b = library.book(l.id) {
            // Already counted as finished a little before the end: just move on.
            if softFinishedID != b.id {
                b.status = Book.statusFinished
                b.finishedAt = Clock.now
                b.lastPlayedAt = Clock.now
                b.positionMs = b.durationMs
                library.changed()
                finished = b.id
                onSyncWorthy?("finished")
            }
            softFinishedID = nil
            // Up Next first, then the next book in the series.
            for nextID in settings.upNext where nextID != b.id {
                if let next = library.book(nextID), !next.isExternal {
                    loaded = nil
                    playBook(nextID)
                    notice = "Up Next: \(next.displayTitle)"
                    return
                }
            }
            if settings.seriesAutoPlay, let next = nextInSeries(b) {
                loaded = nil
                playBook(next.id)
                notice = "Next in \(b.series): \(next.displayTitle)"
            }
        }
    }

    func nextInSeries(_ book: Book) -> Book? {
        let series = book.series.trimmingCharacters(in: .whitespaces)
        guard !series.isEmpty else { return nil }
        let same = library.books().filter {
            $0.id != book.id && $0.isPlayable && $0.series.trimmingCharacters(in: .whitespaces).caseInsensitiveCompare(series) == .orderedSame && $0.status != Book.statusFinished
        }
        if let idx = book.seriesIndex {
            return same.filter { ($0.seriesIndex ?? -1) > idx }.min { ($0.seriesIndex ?? 0) < ($1.seriesIndex ?? 0) }
        }
        return same.sorted { ($0.seriesIndex ?? .greatestFiniteMagnitude, $0.title.lowercased()) < ($1.seriesIndex ?? .greatestFiniteMagnitude, $1.title.lowercased()) }.first
    }

    // MARK: Smart rewind, sleep, interruptions

    /// How far smart rewind goes back after a pause of `gap`, given your setting.
    static func rewind(gapMs: Int64, baseMs: Int64) -> Int64 {
        if baseMs <= 0 || gapMs < 10_000 { return 0 }
        if gapMs < 5 * 60_000 { return max(1_000, baseMs / 2) }
        if gapMs < 3_600_000 { return baseMs }
        if gapMs < 8 * 3_600_000 { return baseMs * 2 }
        return baseMs * 3
    }

    private func smartRewind() {
        let pausedAt = UserDefaults.standard.double(forKey: "pausedAt")
        guard pausedAt > 0 else { return }
        let gap = Int64((Date().timeIntervalSince1970 - pausedAt) * 1000)
        let back = Player.rewind(gapMs: gap, baseMs: Int64(settings.autoRewindSec) * 1000)
        guard back > 0 else { return }
        seek(to: positionMs - back, logged: false)
        if gap >= 5 * 60_000 { notice = "Went back \(back / 1000)s since you paused" }
    }

    private func sleepExpired() {
        let awake = sleep.awakeMs
        pause(reason: ListenEvent.reasonSleep, awakeMs: awake)
        if !casting { av.volume = 1 }
        SleepMarks.set(bookID: loaded?.id ?? "", positionMs: positionMs, awakeMs: awake)
    }

    /// Settings › Playback › When other apps play sound (same three choices as the Fold).
    /// 0: spoken audio, so directions and other spoken prompts pause the book and it picks up after.
    /// 1: ordinary audio, so iOS lowers the book's volume under them instead (the default).
    /// 2: mixes with other apps, so nothing stops it (iOS then shows no lock-screen controls).
    func activateSession() {
        let s = AVAudioSession.sharedInstance()
        let mode = UserDefaults.standard.object(forKey: "otherAudio") == nil ? 1 : UserDefaults.standard.integer(forKey: "otherAudio")
        switch mode {
        case 0: try? s.setCategory(.playback, mode: .spokenAudio, policy: .longFormAudio)
        case 2: try? s.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        default: try? s.setCategory(.playback, mode: .default, policy: .longFormAudio)
        }
        try? s.setActive(true)
    }

    private func interrupted(_ info: [AnyHashable: Any]?) {
        guard let raw = info?[AVAudioSessionInterruptionTypeKey] as? UInt, let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .began {
            if isPlaying {
                pause(reason: ListenEvent.reasonOtherApp)
                resumeAfterInterruption = true
            }
        } else if resumeAfterInterruption {
            resumeAfterInterruption = false
            let opts = (info?[AVAudioSessionInterruptionOptionKey] as? UInt).map { AVAudioSession.InterruptionOptions(rawValue: $0) } ?? []
            if opts.contains(.shouldResume) { resume() }
        }
    }

    @ObservationIgnored private var resumeAfterInterruption = false

    private func routeChanged(_ info: [AnyHashable: Any]?) {
        guard let raw = info?[AVAudioSessionRouteChangeReasonKey] as? UInt, let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        // Headphones unplugged or disconnected: pause (iOS already stopped the sound).
        if reason == .oldDeviceUnavailable, isPlaying { pause(reason: ListenEvent.reasonUnplugged) }
    }

    // MARK: Listening log

    enum LogKind { case play, pause }

    private func log(_ kind: LogKind, at pos: Int64, reason: Int = ListenEvent.reasonNone, to: Int64 = -1) {
        guard let l = loaded else { return }
        let id = l.id
        let last = library.listenLog(id, limit: 3).first { $0.device.isEmpty }
        let now = Clock.now
        switch kind {
        case .play:
            if let last, last.kind == ListenEvent.play, now - last.at < 3_000 { return }
            insert(ListenEvent(bookID: id, at: now, kind: ListenEvent.play, positionMs: pos, speed: speed, reason: reason))
        case .pause:
            if let last, last.kind == ListenEvent.pause, abs(last.positionMs - pos) < 2_000, now - last.at < 3_000 { return }
            insert(ListenEvent(bookID: id, at: now, kind: ListenEvent.pause, positionMs: pos, toMs: to, speed: speed, reason: reason))
        }
    }

    /// A skip or jump. Quick skips in the same direction merge into one entry.
    private func moved(from: Int64, to: Int64) {
        guard let l = loaded, !quietSeek else {
            quietSeek = false
            return
        }
        let delta = to - from
        guard abs(delta) >= 1_500 else { return }
        let skipF = Int64(settings.skipForwardSec) * 1000, skipB = Int64(settings.skipBackSec) * 1000
        let isSkip = abs(delta - skipF) < 1_500 || abs(delta + skipB) < 1_500
        let now = Clock.now
        if let last = library.listenLog(l.id, limit: 3).first(where: { $0.device.isEmpty }),
           last.kind == ListenEvent.skip || last.kind == ListenEvent.jump,
           now - last.at < 8_000,
           (last.toMs - last.positionMs > 0) == (delta > 0) {
            last.at = now
            last.toMs = to
            if !(last.kind == ListenEvent.skip && isSkip) { last.kind = ListenEvent.jump }
            try? library.context.save()
            if last.kind == ListenEvent.jump, abs(last.toMs - last.positionMs) >= 30_000 { lastJump = Jump(bookID: l.id, fromMs: last.positionMs, toMs: to) }
            return
        }
        insert(ListenEvent(bookID: l.id, at: now, kind: isSkip ? ListenEvent.skip : ListenEvent.jump, positionMs: from, toMs: to, speed: speed))
        if !isSkip, abs(delta) >= 30_000 { lastJump = Jump(bookID: l.id, fromMs: from, toMs: to) }
    }

    private func insert(_ e: ListenEvent) {
        let seq = Int64(UserDefaults.standard.integer(forKey: "logSeq")) + 1
        UserDefaults.standard.set(Int(seq), forKey: "logSeq")
        e.seq = seq
        library.context.insert(e)
        try? library.context.save()
        if seq % 25 == 0 { trimLog(e.bookID) }
    }

    private func trimLog(_ bookID: String) {
        let all = library.listenLog(bookID, limit: 2000)
        for e in all.dropFirst(400) { library.context.delete(e) }
        try? library.context.save()
    }

    // MARK: Lock screen and Control Center

    private func setUpRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.resume() }; return .success }
        c.pauseCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.pause() }; return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.toggle() }; return .success }
        c.skipForwardCommand.preferredIntervals = [NSNumber(value: settings.skipForwardSec)]
        c.skipBackwardCommand.preferredIntervals = [NSNumber(value: settings.skipBackSec)]
        c.skipForwardCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(seconds: self?.settings.skipForwardSec ?? 30) }; return .success }
        c.skipBackwardCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(seconds: -(self?.settings.skipBackSec ?? 15)) }; return .success }
        // Headphone double / triple press arrive as next / previous: skip, like most audiobook apps.
        c.nextTrackCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(seconds: self?.settings.skipForwardSec ?? 30) }; return .success }
        c.previousTrackCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.skip(seconds: -(self?.settings.skipBackSec ?? 15)) }; return .success }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            let t = e.positionTime
            MainActor.assumeIsolated {
                guard let self else { return }
                self.seek(to: self.chapterStart + Int64(t * 1000))
            }
            return .success
        }
        c.changePlaybackRateCommand.supportedPlaybackRates = [0.8, 1.0, 1.2, 1.5, 1.8, 2.0]
        c.changePlaybackRateCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackRateCommandEvent else { return .commandFailed }
            let r = Double(e.playbackRate)
            MainActor.assumeIsolated { self?.setSpeed(r) }
            return .success
        }
        c.bookmarkCommand.addTarget { [weak self] _ in MainActor.assumeIsolated { self?.bookmarkHere() }; return .success }
    }

    @ObservationIgnored private var artworkFile: String?
    @ObservationIgnored private var artwork: MPMediaItemArtwork?

    /// The lock screen shows the chapter: its name, its length and how far into it you are.
    func updateNowPlaying(elapsedOnly: Bool = false) {
        let center = MPNowPlayingInfoCenter.default()
        guard let l = loaded else {
            center.nowPlayingInfo = nil
            return
        }
        let chStart = chapterStart
        let chLen = max(chapterEnd - chStart, 1)
        if elapsedOnly, var info = center.nowPlayingInfo {
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Double(positionMs - chStart) / 1000
            info[MPNowPlayingInfoPropertyPlaybackRate] = isPlaying ? speed : 0
            center.nowPlayingInfo = info
            return
        }
        if artworkFile != l.coverFile {
            artworkFile = l.coverFile
            if let img = Covers.image(l.coverFile) {
                artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
            } else {
                artwork = nil
            }
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: chapter?.title ?? l.title,
            MPMediaItemPropertyArtist: l.subtitle,
            MPMediaItemPropertyAlbumTitle: l.title,
            MPMediaItemPropertyPlaybackDuration: Double(chLen) / 1000,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: Double(positionMs - chStart) / 1000,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? speed : 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: speed,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        center.nowPlayingInfo = info
    }
}

/// "Fell asleep?": where the sleep timer stopped a book, and where you were last awake.
enum SleepMarks {
    struct Mark: Codable {
        var bookID: String
        var positionMs: Int64
        var awakeMs: Int64
        var at: Date
    }

    static func set(bookID: String, positionMs: Int64, awakeMs: Int64) {
        let m = Mark(bookID: bookID, positionMs: positionMs, awakeMs: awakeMs, at: Date())
        UserDefaults.standard.set(try? JSONEncoder().encode(m), forKey: "sleepMark")
    }

    static func get() -> Mark? {
        guard let d = UserDefaults.standard.data(forKey: "sleepMark"), let m = try? JSONDecoder().decode(Mark.self, from: d) else { return nil }
        // Only the morning after.
        return Date().timeIntervalSince(m.at) < 16 * 3600 ? m : nil
    }

    static func clear() { UserDefaults.standard.removeObject(forKey: "sleepMark") }
}
