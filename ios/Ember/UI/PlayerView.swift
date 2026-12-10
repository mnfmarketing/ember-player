import SwiftUI
import AVKit

/// The player: full screen on iPhone (swipe down to close); on iPad it slides up from the bottom bar.
struct PlayerView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    var column = false
    /// Closes the player when it isn't presented by SwiftUI (the iPad's slide-up sheet).
    var onClose: (() -> Void)? = nil

    private func close() {
        if let onClose { onClose() } else { dismiss() }
    }

    @State private var scrubbing: Double?
    @State private var sheet: PlayerSheet?
    @State private var locked = false
    @State private var drag: CGFloat = 0
    @State private var car = false
    @State private var pdf = false

    enum PlayerSheet: Identifiable {
        case chapters, sleep, speed, log, marks, sound, clip
        var id: Self { self }
    }

    var body: some View {
        if let l = player.loaded {
            content(l)
        } else {
            VStack(spacing: 12) {
                Image(systemName: "flame.fill").font(.largeTitle).foregroundStyle(Theme.ember)
                Text("Nothing playing").font(.headline)
                if !column { Button("Close") { close() } }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private func content(_ l: Player.Loaded) -> some View {
        let deep = Theme.deep(l.color)
        let soft = Theme.soft(l.color)
        GeometryReader { g in
          if g.size.width > 700, g.size.width > g.size.height * 1.15 {
            // Wide (the iPad's slide-up player): the cover on the left, everything else on the right.
            let side = min(g.size.height - 120, g.size.width * 0.42, 520)
            VStack(spacing: 0) {
                topBar(l, soft: soft)
                HStack(spacing: 40) {
                    CoverView(file: l.coverFile, title: l.title, color: l.color, corner: 16)
                        .frame(width: side, height: side)
                        .shadow(color: .black.opacity(0.5), radius: 24, y: 12)
                        .scaleEffect(player.isPlaying ? 1 : 0.94)
                        .animation(.spring(duration: 0.4), value: player.isPlaying)
                    VStack(spacing: 0) {
                        titleRow(l, soft: soft)
                        HStack(spacing: 8) {
                            Pill(title: "Listening log", icon: "clock.arrow.circlepath") { sheet = .log }
                            if let b = app.library.book(l.id), b.pdf != nil { Pill(title: "PDF", icon: "doc.richtext") { pdf = true } }
                            Pill(title: "Car", icon: "car.fill") { app.carModeOpen = true }
                        }
                        .padding(.top, 10)
                        chapterLine(l, soft: soft).padding(.top, 14)
                        scrubber(l, soft: soft).padding(.top, 8)
                        transport.padding(.top, 8)
                        actionRow(soft: soft).padding(.top, 18)
                        if let name = app.cast.deviceName {
                            Label("Playing on \(name)", systemImage: "tv").font(.caption.weight(.semibold)).foregroundStyle(soft).padding(.top, 6)
                        }
                    }
                    .frame(maxWidth: 460)
                }
                .frame(maxHeight: .infinity)
            }
            .padding(.horizontal, 32)
            .padding(.bottom, 16)
            .frame(width: g.size.width, height: g.size.height)
          } else {
            let coverSide = min(g.size.width - 48, g.size.height * 0.38, 360)
            VStack(spacing: 0) {
                topBar(l, soft: soft)
                Spacer(minLength: 12)
                CoverView(file: l.coverFile, title: l.title, color: l.color, corner: 14)
                    .frame(width: coverSide, height: coverSide)
                    .shadow(color: .black.opacity(0.5), radius: 24, y: 12)
                    .scaleEffect(player.isPlaying ? 1 : 0.94)
                    .animation(.spring(duration: 0.4), value: player.isPlaying)
                    .onTapGesture(count: 2) { }
                Spacer(minLength: 16)
                titleRow(l, soft: soft)
                // Listening log, PDF and Car under the title, as on the Fold.
                HStack(spacing: 8) {
                    Pill(title: "Listening log", icon: "clock.arrow.circlepath") { sheet = .log }
                    if let b = app.library.book(l.id), b.pdf != nil { Pill(title: "PDF", icon: "doc.richtext") { pdf = true } }
                    Pill(title: "Car", icon: "car.fill") { if column { app.carModeOpen = true } else { car = true } }
                }
                .padding(.top, 10)
                chapterLine(l, soft: soft).padding(.top, 12)
                scrubber(l, soft: soft).padding(.top, 6)
                transport.padding(.top, 6)
                actionRow(soft: soft).padding(.top, 16)
                if let name = app.cast.deviceName {
                    Label("Playing on \(name)", systemImage: "tv").font(.caption.weight(.semibold)).foregroundStyle(soft).padding(.top, 6)
                }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, column ? 16 : 4)
            .frame(width: g.size.width, height: g.size.height)
          }
        }
        .foregroundStyle(.white)
        .background(LinearGradient(colors: [deep.opacity(0.95), deep.opacity(0.75), .black.opacity(0.95)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .background(Color.black.ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .offset(y: drag)
        .gesture(DragGesture(minimumDistance: 20).onChanged { v in
            if v.translation.height > 0, v.startLocation.y < 420 { drag = v.translation.height }
        }.onEnded { v in
            if v.translation.height > 140 { close() }
            withAnimation(.spring) { drag = 0 }
        }, including: column ? .none : .all)
        .overlay { if locked { PocketLock(locked: $locked) } }
        .fullScreenCover(isPresented: $car) { CarModeView() }
        .sheet(isPresented: $pdf) { NavigationStack { PDFScreen(bookID: l.id) } }
        .onAppear {
            guard app.testPlayerSheet == "clip" else { return }
            app.testPlayerSheet = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) { sheet = .clip }
        }
        .sheet(item: $sheet) { s in
            switch s {
            case .chapters: ChaptersSheet().presentationDetents([.medium, .large])
            case .sleep: SleepSheet().presentationDetents([.medium])
            case .speed: SpeedSheet().presentationDetents([.height(320)])
            case .log: ListenLogView(bookID: l.id, title: l.title)
            case .marks: BookmarksView(bookID: l.id)
            case .clip: ClipSheet().presentationDetents([.medium, .large])
            case .sound:
                if let b = app.library.book(l.id) { BookSoundView(book: b).presentationDetents([.medium]) }
            }
        }
    }

    private func topBar(_ l: Player.Loaded, soft: Color) -> some View {
        HStack(spacing: 10) {
            if !column {
                Button { close() } label: { Image(systemName: "chevron.down").font(.headline).frame(width: 40, height: 40) }
                    .buttonStyle(.glass).buttonBorderShape(.circle)
                    .accessibilityLabel("Close player")
            }
            Spacer()
            RoutePicker().frame(width: 40, height: 40)
            CastButton().frame(width: 40, height: 40)
                .accessibilityLabel(app.cast.deviceName.map { "Casting to \($0)" } ?? "Cast to a Chromecast")
            // Everything the player doesn't need on screen all the time.
            Menu {
                if !l.isEpisode { Button { sheet = .marks } label: { Label("Bookmarks & clips", systemImage: "bookmark") } }
                if !l.isEpisode { Button { sheet = .sound } label: { Label("Sound & EQ", systemImage: "slider.horizontal.3") } }
                Button { locked = true } label: { Label("Pocket lock", systemImage: "lock") }
                Divider()
                if !l.isEpisode {
                    Button {
                        if !column { close() }
                        app.openBook = BookRoute(id: l.id)
                    } label: { Label("Book details", systemImage: "info.circle") }
                }
                ShareLink(item: "I'm listening to “\(l.title)”\(l.subtitle.isEmpty ? "" : " by \(l.subtitle)").") { Label("Share", systemImage: "square.and.arrow.up") }
            } label: {
                Image(systemName: "ellipsis").font(.headline).frame(width: 40, height: 40)
            }
            .buttonStyle(.glass).buttonBorderShape(.circle)
            .accessibilityLabel("More")
        }
        .padding(.top, 8)
    }

    /// "≡ The Ball · 3 of 6 ›": the chapter you're in, a tap away from the list.
    @ViewBuilder
    private func chapterLine(_ l: Player.Loaded, soft: Color) -> some View {
        if let c = player.chapter, l.chapters.count > 1 {
            Button { sheet = .chapters } label: {
                HStack(spacing: 6) {
                    Image(systemName: "list.bullet")
                    Text(c.title).font(.headline).lineLimit(1)
                    Text("· \(player.chapterIndex + 1) of \(l.chapters.count)").font(.subheadline).foregroundStyle(soft)
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(soft)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Chapter \(player.chapterIndex + 1) of \(l.chapters.count), \(c.title). Open chapters")
        }
    }

    private func titleRow(_ l: Player.Loaded, soft: Color) -> some View {
        VStack(spacing: 2) {
            Text(l.title).font(.title2.weight(.bold)).lineLimit(2).multilineTextAlignment(.center)
            Text(l.subtitle).font(.subheadline).foregroundStyle(soft).lineLimit(1)
        }
        .frame(maxWidth: .infinity)
    }

    private func scrubber(_ l: Player.Loaded, soft: Color) -> some View {
        let wholeBook = app.settings.bookTimeLeft || l.chapters.count <= 1
        let start = wholeBook ? 0 : player.chapterStart
        let end = wholeBook ? l.durationMs : player.chapterEnd
        let length = max(Double(end - start), 1)
        let shown = scrubbing ?? Double(player.positionMs - start)
        return VStack(spacing: 6) {
            Slider(value: Binding(get: { min(max(shown, 0), length) }, set: { scrubbing = $0 }), in: 0...length) { editing in
                if !editing, let s = scrubbing {
                    player.seek(to: start + Int64(s))
                    scrubbing = nil
                }
            }
            .tint(.white)
            .accessibilityLabel(wholeBook ? "Book position" : "Chapter position")
            .accessibilityValue(Fmt.clock(Int64(shown)))
            HStack {
                Text(Fmt.clock(Int64(shown))).monospacedDigit()
                Spacer()
                // Time left in the book at your speed, or percent complete: tap to switch.
                Button { app.settings.showPercent.toggle() } label: {
                    Text(app.settings.showPercent
                        ? "\(l.durationMs > 0 ? Int(player.positionMs * 100 / l.durationMs) : 0)% complete"
                        : "\(Fmt.duration(Int64(Double(max(l.durationMs - player.positionMs, 0)) / player.speed))) left" + (player.speed != 1 ? " · \(Fmt.speed(player.speed))" : ""))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Switches between time left and percent complete")
                Spacer()
                Button {
                    app.settings.bookTimeLeft.toggle()
                } label: {
                    Text("−\(Fmt.clock(Int64((length - shown) / player.speed)))\(wholeBook ? " in book" : " in chapter")").monospacedDigit()
                }
                .buttonStyle(.plain)
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(soft)
        }
    }

    private var transport: some View {
        HStack {
            Button { player.previousChapter() } label: { Image(systemName: "backward.end.fill").font(.title2) }
                .accessibilityLabel("Previous chapter")
            Spacer()
            Button { player.skip(seconds: -app.settings.skipBackSec) } label: { Image(systemName: "gobackward.\(app.settings.skipBackSec)").font(.system(size: 34)) }
                .accessibilityLabel("Skip back \(app.settings.skipBackSec) seconds")
            Spacer()
            Button { player.toggle() } label: {
                Image(systemName: player.isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(Color(red: 0.08, green: 0.07, blue: 0.1))
                    .frame(width: 80, height: 80)
                    .background(Circle().fill(.white))
                    .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
                    .contentTransition(.symbolEffect(.replace))
            }
            .accessibilityLabel(player.isPlaying ? "Pause" : "Play")
            Spacer()
            Button { player.skip(seconds: app.settings.skipForwardSec) } label: { Image(systemName: "goforward.\(app.settings.skipForwardSec)").font(.system(size: 34)) }
                .accessibilityLabel("Skip forward \(app.settings.skipForwardSec) seconds")
            Spacer()
            Button { player.nextChapter() } label: { Image(systemName: "forward.end.fill").font(.title2) }
                .accessibilityLabel("Next chapter")
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.impact(weight: .light), trigger: player.chapterIndex)
    }

    /// Speed, Sleep, Bookmark and Clip: plain icons with labels. Press and hold Speed or Sleep for quick picks.
    private func actionRow(soft: Color) -> some View {
        HStack(spacing: 0) {
            Action(label: "Speed", text: Fmt.speed(player.speed), highlighted: player.speed != 1) { sheet = .speed }
                .contextMenu {
                    ForEach([1.0, 1.25, 1.5, 1.75, 2.0], id: \.self) { sp in
                        Button { player.setSpeed(sp) } label: {
                            if abs(player.speed - sp) < 0.01 { Label(Fmt.speed(sp), systemImage: "checkmark") } else { Text(Fmt.speed(sp)) }
                        }
                    }
                }
            Action(label: player.sleep.shortLabel ?? "Sleep", icon: player.sleep.isOn ? "moon.fill" : "moon", highlighted: player.sleep.isOn) { sheet = .sleep }
                .contextMenu {
                    ForEach([15, 30, 45, 60], id: \.self) { m in
                        Button("\(m) minutes") {
                            app.settings.lastSleepMinutes = m
                            player.sleep.start(minutes: m, positionMs: player.positionMs)
                        }
                    }
                    Button("End of chapter") { player.sleep.startEndOfChapter(positionMs: player.positionMs, chapterEnd: player.chapterEnd) }
                    if player.sleep.isOn { Button("Turn off", role: .destructive) { player.sleep.cancel() } }
                }
            Action(label: "Bookmark", icon: "bookmark") { player.bookmarkHere() }
            Action(label: "Clip", icon: "scissors") { sheet = .clip }
        }
    }
}

/// One of the player's bottom-row actions: an icon (or the speed) over a label, nothing boxed in.
private struct Action: View {
    var label: String
    var icon: String?
    var text: String?
    var highlighted = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Group {
                    if let icon { Image(systemName: icon).font(.title2) } else { Text(text ?? "").font(.title3.weight(.semibold)).monospacedDigit() }
                }
                .frame(height: 30)
                .foregroundStyle(highlighted ? Color.accentColor : .white)
                Text(label).font(.caption).foregroundStyle(highlighted ? Color.accentColor : .white.opacity(0.75)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}

/// AirPlay and Bluetooth outputs.
struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let v = AVRoutePickerView()
        v.tintColor = .white
        v.activeTintColor = .white
        v.prioritizesVideoDevices = false
        return v
    }

    func updateUIView(_ v: AVRoutePickerView, context: Context) {}
}

/// Dims the screen and ignores taps (for listening with the phone in a pocket). Hold to unlock.
private struct PocketLock: View {
    @Binding var locked: Bool
    @State private var holding = false

    var body: some View {
        ZStack {
            Color.black.opacity(0.88).ignoresSafeArea()
            VStack(spacing: 14) {
                Image(systemName: holding ? "lock.open.fill" : "lock.fill").font(.system(size: 44))
                Text("Pocket lock is on").font(.headline)
                Text("Press and hold anywhere to unlock").font(.subheadline).foregroundStyle(.secondary)
            }
            .foregroundStyle(.white)
        }
        .contentShape(Rectangle())
        .onLongPressGesture(minimumDuration: 1) { locked = false } onPressingChanged: { holding = $0 }
        .accessibilityAction(named: "Unlock") { locked = false }
    }
}

struct ChaptersSheet: View {
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    ForEach(Array((player.loaded?.chapters ?? []).enumerated()), id: \.offset) { i, c in
                        Button {
                            player.goTo(chapter: i)
                            dismiss()
                        } label: {
                            // Heard chapters get a check and dim; the one you're in is highlighted.
                            let heard = i < player.chapterIndex
                            HStack {
                                if i == player.chapterIndex {
                                    Image(systemName: "waveform").foregroundStyle(Color.accentColor)
                                } else if heard {
                                    Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
                                }
                                Text(c.title).foregroundStyle(i == player.chapterIndex ? Color.accentColor : heard ? .secondary : .primary)
                                    .fontWeight(i == player.chapterIndex ? .semibold : .regular)
                                Spacer()
                                Text(Fmt.clock(c.endMs - c.startMs)).foregroundStyle(.secondary).monospacedDigit()
                            }
                        }
                        .id(i)
                    }
                }
                .onAppear { proxy.scrollTo(player.chapterIndex, anchor: .center) }
            }
            .navigationTitle("Chapters")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

struct SleepSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if player.sleep.isOn {
                    Section {
                        Button("Turn off", role: .destructive) {
                            player.sleep.cancel()
                            dismiss()
                        }
                    } footer: {
                        Text("Shake your phone to start the timer over.")
                    }
                }
                Section {
                    ForEach([15, 30, 45, 60, 90], id: \.self) { m in
                        Button("\(m) minutes") {
                            app.settings.lastSleepMinutes = m
                            player.sleep.start(minutes: m, positionMs: player.positionMs)
                            dismiss()
                        }
                    }
                    Button("End of chapter") {
                        player.sleep.startEndOfChapter(positionMs: player.positionMs, chapterEnd: player.chapterEnd)
                        dismiss()
                    }
                }
            }
            .navigationTitle("Sleep timer")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

struct SpeedSheet: View {
    @Environment(Player.self) private var player

    var body: some View {
        VStack(spacing: 18) {
            Text(Fmt.speed(player.speed)).font(.system(size: 44, weight: .bold)).monospacedDigit()
            Slider(value: Binding(get: { player.speed }, set: { player.setSpeed(($0 * 20).rounded() / 20) }), in: 0.5...3.0)
                .accessibilityLabel("Speed")
            HStack {
                ForEach([0.8, 1.0, 1.2, 1.5, 2.0], id: \.self) { s in
                    Button(Fmt.speed(s)) { player.setSpeed(s) }
                        .buttonStyle(.glass)
                        .tint(abs(player.speed - s) < 0.01 ? Color.accentColor : nil)
                }
            }
        }
        .padding(24)
    }
}
