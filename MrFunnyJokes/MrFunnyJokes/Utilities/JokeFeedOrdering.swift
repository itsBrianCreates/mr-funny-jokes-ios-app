import Foundation

/// Orders a feed so the jokes a person hasn't seen come first.
///
/// Shared by the home feed and the character pages. Call it once when a feed is
/// built (launch, pull-to-refresh, coming back after a while), never while the
/// person is scrolling: the order has to hold still under their thumb.
enum JokeFeedOrdering {
    /// Unseen jokes added to the catalog within this window lead the feed
    static let recentlyAddedWindow: TimeInterval = 30 * 24 * 60 * 60

    /// - Parameters:
    ///   - jokes: Jokes with `userRating` already applied
    ///   - seenOrder: IDs of jokes whose card has been on screen, least recently seen first
    ///   - ratedIds: IDs of jokes the person has rated
    ///   - viewedIds: IDs of jokes the person has opened (punchline revealed)
    /// - Returns: Unseen jokes, then jokes scrolled past but never opened, then jokes
    ///   already opened or rated. The unseen jokes take turns by teller, each teller
    ///   leading with their newly added ones (`mixedByTeller`); the last two groups run
    ///   least recently seen first, so even a person who has seen everything gets the
    ///   jokes they saw longest ago.
    static func freshFirst(
        _ jokes: [Joke],
        seenOrder: [String],
        ratedIds: Set<String>,
        viewedIds: Set<String>,
        now: Date = Date()
    ) -> [Joke] {
        var seenRank: [String: Int] = [:]
        for (rank, id) in seenOrder.enumerated() {
            seenRank[id] = rank
        }

        var newlyAdded: [Joke] = []
        var unseen: [Joke] = []
        var scrolledPast: [(joke: Joke, rank: Int)] = []
        var finished: [(joke: Joke, rank: Int)] = []

        for joke in jokes {
            let key = joke.firestoreId ?? joke.id.uuidString
            let rank = seenRank[key]

            if joke.userRating != nil || ratedIds.contains(key) || viewedIds.contains(key) {
                finished.append((joke, rank ?? -1))
            } else if let rank {
                scrolledPast.append((joke, rank))
            } else if let createdAt = joke.createdAt, now.timeIntervalSince(createdAt) < recentlyAddedWindow {
                newlyAdded.append(joke)
            } else {
                unseen.append(joke)
            }
        }

        return mixedByTeller(newFirst: newlyAdded, then: unseen)
            + scrolledPast.sorted { $0.rank < $1.rank }.map(\.joke)
            + finished.sorted { $0.rank < $1.rank }.map(\.joke)
    }

    /// The tellers take turns, so a feed never opens on a run of one character.
    ///
    /// Putting every newly added joke first did that: when a batch of one teller's
    /// jokes had just gone into the catalog, a new install opened on 20 or 30 pickup
    /// lines in a row and looked like an app about nothing else. Here each teller's
    /// own jokes are shuffled with their newly added ones first, and the feed deals
    /// one from each teller per round, in a new order each round and never the same
    /// teller twice running while another has jokes left. New jokes still surface
    /// early, a few per teller at a time.
    static func mixedByTeller(newFirst newlyAdded: [Joke], then unseen: [Joke]) -> [Joke] {
        var queues: [String: [Joke]] = [:]
        for joke in newlyAdded.shuffled() + unseen.shuffled() {
            queues[tellerKey(joke), default: []].append(joke)
        }
        // Reversed so the next joke is popped off the end
        for key in queues.keys { queues[key]?.reverse() }

        var mixed: [Joke] = []
        mixed.reserveCapacity(newlyAdded.count + unseen.count)
        var lastTeller: String?

        while !queues.isEmpty {
            var round = queues.keys.shuffled()
            // The teller who ended the last round doesn't start this one
            if round.count > 1, round.first == lastTeller {
                round.swapAt(0, 1)
            }
            for teller in round {
                guard let joke = queues[teller]?.popLast() else { continue }
                mixed.append(joke)
                lastTeller = teller
                if queues[teller]?.isEmpty ?? true { queues[teller] = nil }
            }
        }
        return mixed
    }

    /// `character` holds an ID or a name depending on where the joke came from
    private static func tellerKey(_ joke: Joke) -> String {
        joke.teller?.id ?? joke.character ?? ""
    }
}
