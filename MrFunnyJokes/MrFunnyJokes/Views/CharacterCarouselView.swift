import SwiftUI

/// A horizontal scrolling carousel displaying all character personas
/// Inspired by Apple Fitness+ trainer carousel design
struct CharacterCarouselView: View {
    let characters: [JokeCharacter]
    let onCharacterTap: (JokeCharacter) -> Void

    init(
        characters: [JokeCharacter] = JokeCharacter.allCharacters,
        onCharacterTap: @escaping (JokeCharacter) -> Void
    ) {
        self.characters = characters
        self.onCharacterTap = onCharacterTap
    }

    /// Matches the feed's horizontal padding so the first circle lines up with the cards
    private let edgeInset: CGFloat = 16

    /// Width of the scroll viewport, used to center the circles when they all fit
    @State private var viewportWidth: CGFloat = 0

    var body: some View {
        // Horizontal scrolling carousel
        ScrollView(.horizontal, showsIndicators: false) {
            // Sized so all five fit without scrolling, across an iPhone and in the
            // list pane of a wide window (about 360pt on the iPhone Duo)
            HStack(spacing: 12) {
                ForEach(characters) { character in
                    CharacterCircleView(character: character)
                        .onTapGesture {
                            HapticManager.shared.lightTap()
                            onCharacterTap(character)
                        }
                }
            }
            .padding(.vertical, 4)
            // Centered on wide screens (iPhone Duo inner display); scrolls as before when narrow
            .frame(minWidth: max(0, viewportWidth - edgeInset * 2))
        }
        .contentMargins(.horizontal, edgeInset, for: .scrollContent)
        .onGeometryChange(for: CGFloat.self) { geometry in
            geometry.size.width
        } action: { width in
            viewportWidth = width
        }
        // Clip to the scroll view's own frame (scroll views otherwise draw into the safe
        // area, under the iPhone Duo's control rail), then bleed that frame to the
        // safe-area edges so circles still scroll off the screen edge on iPhone.
        .clipShape(Rectangle())
        .padding(.horizontal, -edgeInset)
    }
}

// MARK: - Character Circle View

/// A circular view displaying a character's icon and name
struct CharacterCircleView: View {
    let character: JokeCharacter

    /// Size of the circular image. The splash screen's faces are the same size.
    static let circleSize: CGFloat = 56

    /// At launch the splash flies its faces here; until they land these stay hidden
    @Environment(SplashHandoff.self) private var splashHandoff: SplashHandoff?

    private var isWaitingForSplash: Bool { splashHandoff?.isHoldingFaces == true }

    var body: some View {
        VStack(spacing: 6) {
            // Circular character image
            Image(character.imageName)
                .resizable()
                .scaledToFill()
                .frame(width: Self.circleSize, height: Self.circleSize)
                .clipShape(Circle())
                .overlay(
                    Circle()
                        .strokeBorder(character.color.opacity(0.3), lineWidth: 2)
                )
                .opacity(isWaitingForSplash ? 0 : 1)
                // Only while the splash is up, so scrolling reports nothing
                .onGeometryChange(for: CGRect.self) { [isWaitingForSplash] geometry in
                    isWaitingForSplash ? geometry.frame(in: .global) : .zero
                } action: { frame in
                    splashHandoff?.setHomeFace(character, frame: frame)
                }

            // Character name
            Text(character.name)
                .font(.caption)
                .fontWeight(.medium)
                .foregroundStyle(.primary)
                .lineLimit(1)
                // "Mr. Funny" is a hair wider than the circle
                .minimumScaleFactor(0.85)
        }
        .frame(width: Self.circleSize)
        .contentShape(Rectangle())
    }
}

// MARK: - Preview

#Preview {
    VStack {
        CharacterCarouselView { character in
            print("Tapped: \(character.name)")
        }
        Spacer()
    }
    .padding(.top)
}
