import SwiftUI

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

/// A character's colors for the full screen joke and share images. Fixed colors, not
/// light/dark adaptive: a share image looks the same whatever the phone is set to.
struct JokePalette {
    /// The background of the full screen joke and of share images: the character's
    /// color, bright enough that `ink` reads on it at 5.9:1 or better (and at 4.8:1
    /// when the ink is at 85%). Red is the tight one: any redder and small text fails.
    let bright: Color
    /// The one dark text and button color: near black, tinted with the character's color
    let ink: Color
    /// Near-black background for dark mode and the Dark image style
    let darkBackground: Color

    static let mrFunny = JokePalette(bright: Color(hex: 0xFDCA01), ink: Color(hex: 0x2A1F00), darkBackground: Color(hex: 0x171512))
    static let mrLove = JokePalette(bright: Color(hex: 0xFF5CA5), ink: Color(hex: 0x260412), darkBackground: Color(hex: 0x181214))
    static let mrBad = JokePalette(bright: Color(hex: 0xFF4C41), ink: Color(hex: 0x220403), darkBackground: Color(hex: 0x191312))
    static let mrSad = JokePalette(bright: Color(hex: 0x57A9FF), ink: Color(hex: 0x041A33), darkBackground: Color(hex: 0x111418))
    static let mrPotty = JokePalette(bright: Color(hex: 0xD0975C), ink: Color(hex: 0x1F0E04), darkBackground: Color(hex: 0x171311))

    static func palette(for character: JokeCharacter?) -> JokePalette {
        switch character?.id {
        case "mr_love": return .mrLove
        case "mr_bad": return .mrBad
        case "mr_sad": return .mrSad
        case "mr_potty": return .mrPotty
        default: return .mrFunny
        }
    }
}

extension JokePalette {
    /// The colors of the full screen joke and of share images, so an image looks like
    /// what was on screen. Every character gets the same treatment: in
    /// light mode, dark ink on their color with a white punchline; in dark mode,
    /// near black with the punchline in their color. The Next button and the
    /// punchline text are always the ink.
    func fullScreenColors(isDark: Bool) -> JokeSurfaceColors {
        if isDark {
            return JokeSurfaceColors(
                background: darkBackground,
                text: .white,
                pill: bright,
                pillText: ink,
                reply: Color(hex: 0x34302C),
                replyText: .white,
                avatarRing: .white.opacity(0.3)
            )
        }
        return JokeSurfaceColors(
            background: bright,
            text: ink,
            pill: .white,
            pillText: ink,
            reply: ink,
            replyText: .white,
            // The ink, not white: a white ring was the brightest thing on the screen
            avatarRing: ink
        )
    }
}

/// The colors one joke layout needs, whatever it is drawn on
struct JokeSurfaceColors {
    var background: Color
    var border: Color? = nil
    /// Setup text, labels and footer
    var text: Color
    /// The punchline pill, and the teller's bubbles in a knock-knock
    var pill: Color
    var pillText: Color
    /// The other side of a knock-knock ("Who's there?")
    var reply: Color
    var replyText: Color
    /// The thin ring around the teller's picture
    var avatarRing: Color = .white
}

extension Joke {
    /// The character telling this joke. `character` holds an ID or a name depending on its source.
    var teller: JokeCharacter? {
        character.flatMap { JokeCharacter.find(byName: $0) }
    }

    /// "Dad joke", "Knock knock", "Pickup line"
    var typeLabel: String {
        switch category {
        case .dadJoke: return "Dad joke"
        case .knockKnock: return "Knock knock"
        case .pickupLine: return "Pickup line"
        }
    }

    var hasPunchline: Bool {
        !punchlineLines.isEmpty
    }
}
