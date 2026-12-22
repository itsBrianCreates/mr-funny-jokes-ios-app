import SwiftUI

/// A joke card with rank badge and rating count for the All-Time Top 10
struct RankedJokeCard: View {
    let rankedJoke: RankedJoke
    let rankingType: RankingType
    let onCopy: () -> Void
    let onSave: () -> Void

    @Environment(\.openFullScreenJoke) private var openFullScreenJoke
    @Environment(\.jokePagingList) private var pagingList

    /// The character associated with this joke, if any
    private var jokeCharacter: JokeCharacter? {
        guard let characterName = rankedJoke.joke.character else { return nil }
        return JokeCharacter.find(byName: characterName)
    }

    private var isFirst: Bool { rankedJoke.rank == 1 }

    private static let gold = Color(red: 1.0, green: 0.84, blue: 0.0)

    /// Badge color based on rank
    private var badgeColor: Color {
        switch rankedJoke.rank {
        case 1:
            return Self.gold
        default:
            return Color.secondary.opacity(0.3) // Subtle gray for all others
        }
    }

    /// Badge text color for contrast
    private var badgeTextColor: Color {
        switch rankedJoke.rank {
        case 1:
            return .black
        default:
            return .primary
        }
    }

    var body: some View {
        Button {
            HapticManager.shared.mediumImpact()
            // Full screen, swiping on through the rest of the Top 10
            openFullScreenJoke?(rankedJoke.joke, list: pagingList)
        } label: {
            HStack(alignment: .top, spacing: 12) {
                // Rank badge
                RankBadge(rank: rankedJoke.rank, color: badgeColor, textColor: badgeTextColor)

                // Joke content
                VStack(alignment: .leading, spacing: 10) {
                    // Setup text
                    Text(rankedJoke.joke.cardText)
                        // The winner reads a size up from the rest
                        .font(isFirst ? .title3.weight(.semibold) : .body.weight(.medium))
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .lineLimit(3)

                    // Metadata row
                    HStack(spacing: 8) {
                        // Character indicator (if available)
                        if let character = jokeCharacter {
                            CharacterIndicatorView(character: character)
                        }

                        Spacer()

                        // Rating count with emoji
                        HStack(spacing: 4) {
                            FaceIcon(rankingType)
                                .frame(width: 14, height: 14)
                            Text("\(rankedJoke.count)")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .padding()
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            // First place sits on a wash of gold with a gold edge
            .background(Self.gold.opacity(isFirst ? 0.22 : 0), in: RoundedRectangle(cornerRadius: 16))
            .overlay {
                if isFirst {
                    RoundedRectangle(cornerRadius: 16)
                        .strokeBorder(Self.gold.opacity(0.9), lineWidth: 1.5)
                }
            }
            .shadow(color: .black.opacity(0.05), radius: 2, x: 0, y: 1)
        }
        .buttonStyle(.plain)
        .jokeZoomSource(rankedJoke.joke)
        .jokeCardMenu(joke: rankedJoke.joke, onCopy: onCopy, onSave: onSave)
    }
}

// MARK: - Rank Badge

struct RankBadge: View {
    let rank: Int
    let color: Color
    let textColor: Color

    /// The same size for every rank
    private let size: CGFloat = 36

    var body: some View {
        // Every rank is a number, first place included: "#1" in black on gold
        Text("#\(rank)")
            .font(.system(size: rank < 10 ? 14 : 12, weight: .bold))
            .foregroundStyle(textColor)
            .frame(width: size, height: size)
            .background(color, in: Circle())
    }
}

// MARK: - Preview

#Preview {
    ScrollView {
        VStack(spacing: 16) {
            // #1 - Gold with crown
            RankedJokeCard(
                rankedJoke: RankedJoke(
                    rank: 1,
                    count: 347,
                    joke: Joke(
                        category: .dadJoke,
                        setup: "Why don't scientists trust atoms?",
                        punchline: "Because they make up everything!",
                        character: "mr_funny"
                    )
                ),
                rankingType: .hilarious,
                onCopy: {},
                onSave: {}
            )

            // #2 - Silver
            RankedJokeCard(
                rankedJoke: RankedJoke(
                    rank: 2,
                    count: 298,
                    joke: Joke(
                        category: .dadJoke,
                        setup: "I told my wife she was drawing her eyebrows too high.",
                        punchline: "She looked surprised.",
                        character: "mr_funny"
                    )
                ),
                rankingType: .hilarious,
                onCopy: {},
                onSave: {}
            )

            // #3 - Bronze
            RankedJokeCard(
                rankedJoke: RankedJoke(
                    rank: 3,
                    count: 245,
                    joke: Joke(
                        category: .knockKnock,
                        setup: "Knock, knock. Who's there? Nobel.",
                        punchline: "Nobel who? Nobel, that's why I knocked!",
                        character: "mr_funny"
                    )
                ),
                rankingType: .hilarious,
                onCopy: {},
                onSave: {}
            )

            // #10 - Regular
            RankedJokeCard(
                rankedJoke: RankedJoke(
                    rank: 10,
                    count: 89,
                    joke: Joke(
                        category: .dadJoke,
                        setup: "What do you call a fake noodle?",
                        punchline: "An impasta!",
                        character: "mr_potty"
                    )
                ),
                rankingType: .horrible,
                onCopy: {},
                onSave: {}
            )
        }
        .padding()
    }
}
