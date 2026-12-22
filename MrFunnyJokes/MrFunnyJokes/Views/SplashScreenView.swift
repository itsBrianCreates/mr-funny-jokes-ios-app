import SwiftUI

/// Shown while the app starts. Its first frame is the launch screen's: the same
/// background and title images in the same place (`LaunchScreen.storyboard`), so the
/// title is on screen from the tap on the icon until Home. The characters bounce in
/// under it, and when Home is ready they fly to their places in its character row.
struct SplashScreenView: View {
    let handoff: SplashHandoff
    /// The faces come in when this is set; until then there is only
    /// the title, as on the launch screen
    let isAnimating: Bool
    /// Set once Home takes over
    let isLeaving: Bool

    private let characters = JokeCharacter.allCharacters

    /// The title sits this far above the middle of the screen. The launch storyboard
    /// has the same number.
    private static let titleOffset: CGFloat = -140
    private static let facesOffset: CGFloat = -43
    private static let messageOffset: CGFloat = 38

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var showMessage = false
    @State private var leavingSince: Date?

    /// Loading messages that cycle through
    private let loadingMessages = [
        "Loading some laughs...",
        "Warming up the punchlines...",
        "Gathering the giggles...",
        "Preparing the grins..."
    ]
    @State private var currentMessageIndex = 0

    var body: some View {
        ZStack {
            Image("LaunchBackground")
                .resizable()
                .accessibilityHidden(true)
                .animation(.easeOut(duration: 0.35)) { $0.opacity(isLeaving ? 0 : 1) }

            Image("LaunchTitle")
                .accessibilityLabel("Mr. Funny Jokes")
                .animation(.easeOut(duration: 0.2)) { $0.opacity(isLeaving ? 0 : 1) }
                .offset(y: Self.titleOffset)

            TimelineView(.animation(paused: reduceMotion)) { timeline in
                HStack(spacing: 12) {
                    ForEach(Array(characters.enumerated()), id: \.element.id) { index, character in
                        SplashFace(
                            character: character,
                            index: index,
                            wave: wave(at: timeline.date, index: index),
                            flight: flight(at: timeline.date, index: index),
                            isShowing: isAnimating,
                            isLeaving: isLeaving,
                            landing: handoff.landing(for: character)
                        )
                    }
                }
            }
            .offset(y: Self.facesOffset)
            .accessibilityHidden(true)

            Text(loadingMessages[currentMessageIndex])
                .font(.subheadline)
                .fontWeight(.medium)
                .foregroundStyle(.secondary)
                .contentTransition(.opacity)
                .id(currentMessageIndex)
                .animation(.easeOut(duration: 0.2)) { $0.opacity(showMessage && !isLeaving ? 1 : 0) }
                .offset(y: Self.messageOffset)
        }
        // The launch screen is laid out on the whole screen, so this is too
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .ignoresSafeArea()
        .allowsHitTesting(!isLeaving)
        .onChange(of: isLeaving) { _, isLeaving in
            leavingSince = isLeaving ? .now : nil
        }
        .task(id: isAnimating) {
            guard isAnimating else { return }
            // Only on a slow start: on a usual one it would be gone before it was read
            try? await Task.sleep(for: .seconds(0.8))
            guard !Task.isCancelled else { return }
            showMessage = true
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                withAnimation(.easeInOut(duration: 0.3)) {
                    currentMessageIndex = (currentMessageIndex + 1) % loadingMessages.count
                }
            }
        }
    }

    /// Where a face is in its bounce, from -1 to 1. Each is a little behind the one
    /// before it, which makes the wave. It dies down as the faces leave.
    private func wave(at date: Date, index: Int) -> CGFloat {
        guard !reduceMotion else { return 0 }
        let strength = leavingSince.map { max(0, 1 - date.timeIntervalSince($0) / 0.25) } ?? 1
        return sin(date.timeIntervalSinceReferenceDate * 4 + Double(index) * 0.8) * strength
    }

    /// How far a face is on its way to Home: 0 here, 1 there, a touch over 1 as it
    /// lands. Each sets off just after the one before it. Read off the clock like the
    /// wave: an `.animation` on the offset, redrawn on every tick, jumped to its end.
    private func flight(at date: Date, index: Int) -> CGFloat {
        guard let leavingSince else { return 0 }
        let time = date.timeIntervalSince(leavingSince) - Double(index) * 0.03
        return time <= 0 ? 0 : Spring(duration: 0.45, bounce: 0.15).value(target: 1, time: time)
    }
}

// MARK: - Splash Face

/// One character on the splash: bounces in the wave, then flies to its place on Home
private struct SplashFace: View {
    let character: JokeCharacter
    let index: Int
    /// -1 to 1
    let wave: CGFloat
    /// 0 on the splash, 1 in its place on Home
    let flight: CGFloat
    let isShowing: Bool
    let isLeaving: Bool
    /// Home's own picture of this character, on screen. Nil when it isn't showing;
    /// the face then fades where it is.
    let landing: CGRect?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var frame: CGRect = .zero

    /// The size of Home's
    private let size = CharacterCircleView.circleSize

    private var offset: CGSize {
        guard let landing else { return .zero }
        return CGSize(
            width: (landing.midX - frame.midX) * flight,
            height: (landing.midY - frame.midY) * flight
        )
    }

    var body: some View {
        let glow = 1 - min(max(flight, 0), 1)
        Image(character.imageName)
            .resizable()
            .scaledToFill()
            .frame(width: size, height: size)
            .clipShape(Circle())
            // Lands looking exactly like Home's: the glow goes, the ring thins out
            .overlay {
                Circle().strokeBorder(character.color.opacity(0.3 + 0.1 * glow), lineWidth: 2)
            }
            .background {
                Circle()
                    .fill(character.color.opacity(0.2 * glow))
                    .padding(-4)
                    .blur(radius: 4)
            }
            .shadow(color: character.color.opacity(0.3 * glow), radius: 8, y: 4)
            .scaleEffect(1 + wave * 0.05)
            .offset(y: wave * 8)
            .animation(.spring(duration: 0.35, bounce: 0.35).delay(Double(index) * 0.04)) {
                $0
                    .scaleEffect(isShowing || reduceMotion ? 1 : 0.5)
                    .opacity(isShowing ? 1 : 0)
            }
            .offset(offset)
            .animation(.easeOut(duration: 0.2)) { $0.opacity(isLeaving && landing == nil ? 0 : 1) }
            .onGeometryChange(for: CGRect.self) { geometry in
                geometry.frame(in: .global)
            } action: { frame = $0 }
            .frame(width: size + 8)
    }
}

// MARK: - Handoff

/// Hands the five faces over from the splash to Home's character row. The splash asks
/// where Home's are, flies its own there, and only then does Home show its own, so
/// there is never a second row of the same faces.
@MainActor
@Observable
final class SplashHandoff {
    /// True while the splash has the faces, so Home leaves their places empty
    private(set) var isHoldingFaces = true

    /// False when the app opens on another tab (a topic link)
    @ObservationIgnored var homeIsShowing = true

    /// Home's faces on screen, by character ID
    @ObservationIgnored private var homeFaces: [String: CGRect] = [:]

    /// How long until every face has landed and come to rest
    static let flightDuration: Double = 0.75

    func setHomeFace(_ character: JokeCharacter, frame: CGRect) {
        guard isHoldingFaces, !frame.isEmpty else { return }
        homeFaces[character.id] = frame
    }

    /// Where to fly to; nil when there is nowhere to land
    func landing(for character: JokeCharacter) -> CGRect? {
        canLand ? homeFaces[character.id] : nil
    }

    var canLand: Bool {
        isHoldingFaces && homeIsShowing && homeFaces.count == JokeCharacter.allCharacters.count
    }

    /// Home shows its own faces from here on
    func release() {
        isHoldingFaces = false
    }
}

// MARK: - Preview

#Preview {
    SplashScreenView(handoff: SplashHandoff(), isAnimating: true, isLeaving: false)
}
