import Foundation
import FirebaseFirestore

// MARK: - Firestore Joke Model

/// Represents a joke document from the Firestore "jokes" collection
struct FirestoreJoke: Codable, Identifiable {
    @DocumentID var id: String?
    let text: String
    let type: String
    let character: String?
    let tags: [String]?
    let sfw: Bool?
    let source: String?
    let createdAt: Date?
    let updatedAt: Timestamp?
    let ratingCount: Int?
    let ratingSum: Int?
    let ratingAvg: Double?
    let likes: Int?
    let dislikes: Int?
    let shares: Int?
    let popularityScore: Double?

    enum CodingKeys: String, CodingKey {
        case id
        case text
        case type
        case character
        case tags
        case sfw
        case source
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case ratingCount = "rating_count"
        case ratingSum = "rating_sum"
        case ratingAvg = "rating_avg"
        case likes
        case dislikes
        case shares
        case popularityScore = "popularity_score"
    }

    /// Converts Firestore joke to the app's Joke model
    func toJoke() -> Joke {
        Joke(
            firestoreId: id,
            text: text,
            type: type,
            character: character,
            tags: tags,
            sfw: sfw,
            source: source,
            createdAt: createdAt,
            ratingCount: ratingCount,
            ratingAvg: ratingAvg,
            likes: likes,
            dislikes: dislikes,
            shares: shares,
            popularityScore: popularityScore
        )
    }
}

extension Joke {
    /// A joke from its stored fields, whether they came from a Firestore document or
    /// from the catalog file: `text` is split into setup and punchline here.
    init(
        firestoreId: String?,
        text: String,
        type: String,
        character: String?,
        tags: [String]?,
        sfw: Bool?,
        source: String?,
        createdAt: Date?,
        ratingCount: Int?,
        ratingAvg: Double?,
        likes: Int?,
        dislikes: Int?,
        shares: Int?,
        popularityScore: Double?
    ) {
        var category = JokeCategory.fromFirestoreType(type)

        // Detect knock-knock jokes by text content, regardless of stored type
        // This handles cases where jokes are stored with incorrect type values
        if JokeTextParser.isKnockKnock(text) {
            category = .knockKnock
        }

        let (setup, punchline) = JokeTextParser.split(text, isKnockKnock: category == .knockKnock)

        self.init(
            id: firestoreId.map(Joke.stableID(forFirestoreId:)) ?? UUID(),
            category: category,
            setup: setup,
            punchline: punchline,
            firestoreId: firestoreId,
            character: character,
            tags: tags,
            sfw: sfw ?? true,
            source: source,
            ratingCount: ratingCount ?? 0,
            ratingAvg: ratingAvg ?? 0.0,
            likes: likes ?? 0,
            dislikes: dislikes ?? 0,
            shares: shares ?? 0,
            popularityScore: popularityScore ?? 0.0,
            createdAt: createdAt
        )
    }
}

// MARK: - Firestore Character Model

/// Represents a character document from the Firestore "characters" collection
struct FirestoreCharacter: Codable, Identifiable {
    @DocumentID var id: String?
    let name: String
    let personality: String?
    let jokeTypes: [String]?

    enum CodingKeys: String, CodingKey {
        case id
        case name
        case personality
        case jokeTypes = "joke_types"
    }
}

// MARK: - Weekly Rankings Models

/// Represents a ranked joke entry in the weekly top 10
struct RankedJokeEntry: Codable, Identifiable {
    let jokeId: String
    let count: Int
    let rank: Int

    var id: String { jokeId }

    enum CodingKeys: String, CodingKey {
        case jokeId = "joke_id"
        case count
        case rank
    }
}

/// Represents rankings from the Firestore "weekly_rankings" collection
/// Document ID: "all_time" for cumulative rankings
struct WeeklyRankings: Codable {
    let weekId: String
    let weekStart: Date?
    let weekEnd: Date?
    let hilarious: [RankedJokeEntry]
    let horrible: [RankedJokeEntry]
    let totalHilariousRatings: Int
    let totalHorribleRatings: Int
    let computedAt: Date

    enum CodingKeys: String, CodingKey {
        case weekId = "week_id"
        case weekStart = "week_start"
        case weekEnd = "week_end"
        case hilarious
        case horrible
        case totalHilariousRatings = "total_hilarious_ratings"
        case totalHorribleRatings = "total_horrible_ratings"
        case computedAt = "computed_at"
    }
}

/// A ranked joke with its full joke data loaded
struct RankedJoke: Identifiable {
    let rank: Int
    let count: Int
    let joke: Joke

    var id: String { joke.firestoreId ?? joke.id.uuidString }
}

/// Type of ranking list
enum RankingType: String, CaseIterable, Identifiable {
    // Shown as the list's name. The cases keep the names the data uses
    // (`rating_events`, analytics); readers see the plainer words.
    case hilarious = "Funny"
    case horrible = "Not funny"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .hilarious: return "Funniest"
        case .horrible: return "Least funny"
        }
    }

    var ratingLabel: String {
        switch self {
        case .hilarious: return "hilarious"
        case .horrible: return "horrible"
        }
    }
}

// MARK: - JokeCategory Extension for Firestore

extension JokeCategory {
    /// Maps Firestore type string to JokeCategory
    static func fromFirestoreType(_ type: String) -> JokeCategory {
        let normalizedType = type.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)

        switch normalizedType {
        case "dad", "dad joke", "dad_joke", "dadjoke", "dad jokes":
            return .dadJoke
        case "knock", "knock-knock", "knock_knock", "knockknock", "knock-knock jokes":
            return .knockKnock
        case "pickup", "pickup line", "pickup_line", "pickupline", "pick up line", "pick up lines":
            return .pickupLine
        default:
            // Default to dad joke for unknown types
            return .dadJoke
        }
    }

    /// Returns the Firestore type string for this category
    /// Must match the type values stored in the database (e.g., from add-jokes.js)
    var firestoreType: String {
        switch self {
        case .dadJoke:
            return "dad_joke"
        case .knockKnock:
            return "knock_knock"
        case .pickupLine:
            return "pickup_line"
        }
    }

    /// Returns all possible Firestore type strings for this category
    /// Used for querying to handle inconsistent type values in the database
    var firestoreTypeVariants: [String] {
        switch self {
        case .dadJoke:
            return ["dad", "dad joke", "dad_joke", "dadjoke", "dad jokes"]
        case .knockKnock:
            return ["knock", "knock-knock", "knock_knock", "knockknock", "knock-knock jokes"]
        case .pickupLine:
            return ["pickup", "pickup line", "pickup_line", "pickupline", "pick up line", "pick up lines"]
        }
    }
}
