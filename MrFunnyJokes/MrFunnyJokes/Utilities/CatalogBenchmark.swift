#if DEBUG
import SwiftUI

/// Debug builds only. Times the work the app does over the whole catalog, so a bigger
/// catalog can be checked before it ships. Use a throwaway simulator: it marks hundreds
/// of jokes as rated, saved and seen first, the way a long-time reader's phone would be.
///
///     node functions/catalog.js --synthetic 5000 --serve 8787
///     xcrun simctl launch booted com.mrfunnyjokes.app -benchmarkCatalog \
///         -catalogFileURL http://localhost:8787/catalog/jokes.json
///     cat "$(xcrun simctl get_app_container booted com.mrfunnyjokes.app data)/Documents/CatalogBenchmark.txt"
///
/// Without `-catalogFileURL` it times the real catalog.
@MainActor
enum CatalogBenchmark {
    static func runIfRequested(with viewModel: JokeViewModel) {
        guard ProcessInfo.processInfo.arguments.contains("-benchmarkCatalog") else { return }
        Task {
            // Wait for the catalog: the starter jokes alone are not worth timing
            for _ in 0..<120 where viewModel.isInitialLoading || viewModel.isDownloadingCatalog || JokeCatalogService.shared.jokes.isEmpty {
                try? await Task.sleep(for: .milliseconds(500))
            }
            await run(with: viewModel)
        }
    }

    private static func run(with viewModel: JokeViewModel) async {
        let catalog = JokeCatalogService.shared.jokes
        let storage = LocalStorageService.shared
        var lines: [String] = []

        func record(_ name: String, runs: Int = 15, _ work: () -> Void) {
            let clock = ContinuousClock()
            var times: [Double] = []
            for _ in 0..<runs {
                let duration = clock.measure(work)
                times.append(Double(duration.components.seconds) * 1000 + Double(duration.components.attoseconds) / 1e15)
            }
            times.sort()
            let line = String(format: "%-46@ %9.3f ms  (fastest %.3f)", name as NSString, times[times.count / 2], times[0])
            lines.append(line)
            print(line)
        }

        // A long-time reader: a few hundred ratings and saves, most of the catalog seen
        let ids = catalog.compactMap(\.firestoreId)
        for (index, joke) in catalog.enumerated() {
            guard let id = joke.firestoreId else { continue }
            if index % 12 == 0 { storage.saveRating(for: joke.id, firestoreId: id, rating: index % 24 == 0 ? 5 : 1) }
            if index % 33 == 0 { storage.saveJoke(firestoreId: id) }
            if index % 6 == 0 { storage.markViewed(firestoreId: id) }
        }
        storage.beginImpressionSession()
        for id in ids.prefix(ids.count * 3 / 5) { storage.markImpression(firestoreId: id) }

        lines.append("\(catalog.count) jokes; \(storage.getRatedJokeIds().count) rated, \(storage.getImpressionOrder().count) seen, \(storage.getViewedIdsFast().count) opened")
        print(lines[0])

        // Launch and pull-to-refresh
        if let data = try? JSONEncoder().encode(catalog) {
            record("Decode catalog saved on device", runs: 5) { _ = try? JSONDecoder().decode([Joke].self, from: data) }
        }
        record("Fresh feed (launch, pull to refresh)", runs: 5) { viewModel.benchmarkShowFreshFeed() }
        record("Merge a late catalog into the feed", runs: 5) { viewModel.benchmarkMergeCatalog() }
        record("JokeFeedOrdering.freshFirst") {
            _ = JokeFeedOrdering.freshFirst(
                catalog,
                seenOrder: storage.getImpressionOrder(),
                ratedIds: storage.getRatedJokeIdsFast(),
                viewedIds: storage.getViewedIdsFast()
            )
        }

        // Every redraw of Home
        record("Home feed list (filteredJokes, All)") { _ = viewModel.filteredJokes }
        viewModel.selectedCategory = .dadJoke
        record("Home feed list (filteredJokes, one type)") { _ = viewModel.filteredJokes }
        viewModel.selectedCategory = nil
        record("Joke of the Day lookup") { _ = viewModel.jokeOfTheDay }
        record("Full screen paging order (homeFeedOrder)") { _ = viewModel.homeFeedOrder }
        record("Topic counts (JokeTopic.browsable)") { _ = viewModel.browsableTopics }
        record("Seasonal topic on Home (JokeTopic.inSeason)") { _ = viewModel.inSeasonTopic }
        record("Topic counts, worked out afresh") { _ = JokeTopic.browsable(in: viewModel.jokes) }

        // Search and topic pages
        record("Search, one keystroke (\"pizza\")") { _ = viewModel.searchJokeIds(matching: "pizza") }
        record("Search, no match (\"zzzz\")") { _ = viewModel.searchJokeIds(matching: "zzzz") }
        let found = viewModel.searchJokeIds(matching: "pizza")
        record("Search results redraw (\(found.count) results)") { _ = viewModel.jokes(withIds: found) }
        if let topic = JokeTopic.all.first(where: { $0.id == "food" }) {
            record("Open a topic page (Food)") { _ = viewModel.freshFirstJokes(in: topic) }
        }
        record("Open a joke-type page (dad jokes)") { _ = viewModel.freshFirstJokes(ofType: .dadJoke) }

        // Per tap or per card
        record("Me tab list (savedJokes)") { _ = viewModel.savedJokes }
        // What a tap costs: the lists are thrown away and worked out again
        if let joke = viewModel.jokes.first {
            record("Save a joke, then redraw Home and Me", runs: 10) {
                viewModel.saveJoke(joke)
                _ = viewModel.filteredJokes
                _ = viewModel.savedJokes
                _ = viewModel.topicJokeCounts
            }
        }
        if let last = viewModel.jokes.last {
            record("Freshest copy of a joke (joke(matching:))") { _ = viewModel.joke(matching: last) }
        }
        let unseen = ids.suffix(200)
        var next = unseen.startIndex
        record("Mark a card as seen (markImpression)", runs: 100) {
            storage.markImpression(firestoreId: unseen[next])
            next += 1
        }
        if let joke = catalog.last {
            record("Is one joke rated and saved (storage)", runs: 100) {
                _ = storage.getRating(for: joke.id, firestoreId: joke.firestoreId)
                _ = storage.isJokeSaved(firestoreId: joke.firestoreId ?? "")
            }
        }

        // A character's page
        let character = CharacterDetailViewModel(character: JokeCharacter.allCharacters[0])
        let clock = ContinuousClock()
        let load = await clock.measure { await character.loadJokes() }
        let loadLine = String(format: "%-46@ %9.3f ms  (once)", "Open a character page (loadJokes)" as NSString,
                              Double(load.components.seconds) * 1000 + Double(load.components.attoseconds) / 1e15)
        lines.append(loadLine)
        print(loadLine)
        record("Character page list (filteredJokes)") { _ = character.filteredJokes }

        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CatalogBenchmark.txt")
        try? lines.joined(separator: "\n").write(to: file, atomically: true, encoding: .utf8)
        print("Catalog benchmark written to \(file.path)")
    }
}
#endif
