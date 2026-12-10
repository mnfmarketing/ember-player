import SwiftUI

/// The player as a bar: along the bottom on iPad (details on the left half; speed, play and the sleep
/// timer grouped on the right half, as in Apple Music), and over the bottom of the page while you read.
/// Tap it to open the player; swipe it left or right to skip.
struct PlayerBar: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    var wide: Bool
    var onOpen: () -> Void

    var body: some View {
        if let l = player.loaded {
            Group {
                if wide {
                    HStack(spacing: 0) {
                        details(l, cover: 44)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                            .onTapGesture(perform: onOpen)
                        HStack(spacing: 30) {
                            speedMenu
                            playButton(size: 42)
                            sleepMenu
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 10)
                    .padding(.bottom, 12)
                } else {
                    HStack(spacing: 10) {
                        details(l, cover: 38)
                            .contentShape(Rectangle())
                            .onTapGesture(perform: onOpen)
                        speedMenu
                        sleepMenu
                        playButton(size: 36)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                }
            }
            .overlay(alignment: .bottom) {
                GeometryReader { g in
                    let f = l.durationMs > 0 ? min(max(Double(player.positionMs) / Double(l.durationMs), 0), 1) : 0
                    ZStack(alignment: .leading) {
                        Capsule().fill(.primary.opacity(0.12))
                        Capsule().fill(Color.accentColor).frame(width: g.size.width * f)
                    }
                }
                .frame(height: 2)
                .padding(.horizontal, wide ? 18 : 14)
                .padding(.bottom, 3)
            }
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 30).onEnded { v in
                guard abs(v.translation.width) > abs(v.translation.height), abs(v.translation.width) > 60 else { return }
                player.skip(seconds: v.translation.width < 0 ? app.settings.skipForwardSec : -app.settings.skipBackSec)
            })
            .accessibilityElement(children: .contain)
        }
    }

    private func details(_ l: Player.Loaded, cover: CGFloat) -> some View {
        HStack(spacing: 12) {
            CoverView(file: l.coverFile, title: l.title, color: l.color, corner: 7)
                .frame(width: cover, height: cover)
            VStack(alignment: .leading, spacing: 1) {
                Text(l.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(subtitle(l)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
    }

    private func playButton(size: CGFloat) -> some View {
        Button { player.toggle() } label: {
            Image(systemName: player.isPlaying ? "pause.fill" : "play.fill")
                .font(.system(size: size * 0.42, weight: .semibold))
                .foregroundStyle(Color(uiColor: .systemBackground))
                .frame(width: size, height: size)
                .background(Circle().fill(.primary))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(player.isPlaying ? "Pause" : "Play")
    }

    private var speedMenu: some View {
        Menu {
            ForEach([0.8, 1.0, 1.1, 1.2, 1.25, 1.3, 1.5, 1.75, 2.0], id: \.self) { sp in
                Button { player.setSpeed(sp) } label: {
                    if abs(player.speed - sp) < 0.01 { Label(Fmt.speed(sp), systemImage: "checkmark") } else { Text(Fmt.speed(sp)) }
                }
            }
        } label: {
            Text(Fmt.speed(player.speed))
                .font(.subheadline.weight(.semibold)).monospacedDigit()
                .foregroundStyle(player.speed != 1 ? Color.accentColor : .secondary)
                .frame(minWidth: 36, minHeight: 36)
        }
        .accessibilityLabel("Speed \(Fmt.speed(player.speed))")
    }

    private var sleepMenu: some View {
        Menu {
            ForEach([15, 30, 45, 60], id: \.self) { m in
                Button("\(m) minutes") {
                    app.settings.lastSleepMinutes = m
                    player.sleep.start(minutes: m, positionMs: player.positionMs)
                }
            }
            Button("End of chapter") { player.sleep.startEndOfChapter(positionMs: player.positionMs, chapterEnd: player.chapterEnd) }
            if player.sleep.isOn { Button("Turn off", role: .destructive) { player.sleep.cancel() } }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: player.sleep.isOn ? "moon.fill" : "moon")
                if let s = player.sleep.shortLabel { Text(s).font(.caption.weight(.semibold)).monospacedDigit() }
            }
            .font(.body)
            .foregroundStyle(player.sleep.isOn ? Color.accentColor : .secondary)
            .frame(minWidth: 36, minHeight: 36)
        }
        .accessibilityLabel(player.sleep.isOn ? "Sleep timer on" : "Sleep timer")
    }

    private func subtitle(_ l: Player.Loaded) -> String {
        let tail = app.settings.showPercent
            ? "\(l.durationMs > 0 ? Int(player.positionMs * 100 / l.durationMs) : 0)%"
            : "\(Fmt.duration(Int64(Double(max(player.chapterEnd - player.positionMs, 0)) / player.speed))) left"
        if let ch = player.chapter { return "\(ch.title) · \(tail)" }
        return l.subtitle
    }
}

/// iPad: the player slides up from the bottom, rounded on top and joined to the bottom of the screen,
/// with the screen behind stepping back and dimming (as Apple Music does).
struct PlayerSheet: ViewModifier {
    @Binding var open: Bool

    func body(content: Content) -> some View {
        content
            .scaleEffect(open ? 0.94 : 1, anchor: .center)
            .clipShape(RoundedRectangle(cornerRadius: open ? 18 : 0, style: .continuous))
            .background(Color.black.ignoresSafeArea())
            .overlay {
                ZStack(alignment: .bottom) {
                    if open {
                        Color.black.opacity(0.35).ignoresSafeArea()
                            .onTapGesture { open = false }
                            .transition(.opacity)
                        PlayerView(onClose: { open = false })
                            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous))
                            .overlay(alignment: .top) {
                                Capsule().fill(.white.opacity(0.45)).frame(width: 40, height: 5).padding(.top, 7)
                            }
                            .padding(.top, 12)
                            .ignoresSafeArea(edges: .bottom)
                            .transition(.move(edge: .bottom))
                    }
                }
                .animation(.spring(duration: 0.4, bounce: 0.06), value: open)
            }
            .animation(.spring(duration: 0.4, bounce: 0.06), value: open)
    }
}

extension View {
    func playerSheet(open: Binding<Bool>) -> some View { modifier(PlayerSheet(open: open)) }
}
