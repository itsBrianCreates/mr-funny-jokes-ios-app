import SwiftUI
import Combine

struct SearchView: View {
    @ObservedObject var viewModel: JokeViewModel
    @State private var searchText = ""
    @State private var debouncedSearchText = ""
    @State private var animateIcon = false
    @State private var lastJokesHash: Int = 0

    @Environment(\.openJokes) private var openJokes

    /// Cached firestoreIds of matching jokes (stable across refreshes)
    @State private var cachedResultIds: [String] = []

    /// Publisher for debouncing search input
    private let searchTextPublisher = PassthroughSubject<String, Never>()

    /// Returns fresh jokes from viewModel.jokes matching the cached IDs
    /// This ensures ratings and other updates are reflected immediately
    private var searchResults: [Joke] {
        guard !cachedResultIds.isEmpty else { return [] }

        return viewModel.jokes(withIds: cachedResultIds)
    }

    /// Performs the actual search and caches matching joke IDs
    private func performSearch(query: String) {
        cachedResultIds = viewModel.searchJokeIds(matching: query)
    }

    var body: some View {
        Group {
            if searchText.isEmpty {
                let topics = viewModel.browsableTopics
                if topics.isEmpty {
                    // Catalog not loaded yet
                    emptyState
                } else {
                    TopicBrowseView(topics: topics) { topic in
                        AnalyticsService.shared.logTopicSelected(topicId: topic.id, source: "search")
                        openJokes?(.topic(topic))
                    }
                }
            } else if searchResults.isEmpty {
                noResultsState
            } else {
                resultsList
                    .environment(\.jokePagingList, searchResults)
            }
        }
        // Always shown: the browse grid scrolls, and the default drawer hides until pulled down
        .searchable(text: $searchText, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search jokes")
        .onChange(of: searchText) { _, newValue in
            searchTextPublisher.send(newValue)
        }
        .onChange(of: viewModel.jokes.count) { _, _ in
            // Re-search when jokes array changes (e.g., after refresh)
            let newHash = viewModel.jokes.count
            if lastJokesHash != newHash {
                lastJokesHash = newHash
                performSearch(query: debouncedSearchText)
            }
        }
        .onReceive(
            searchTextPublisher
                .debounce(for: .milliseconds(300), scheduler: RunLoop.main)
        ) { debouncedValue in
            debouncedSearchText = debouncedValue
            performSearch(query: debouncedValue)
        }
        // Listen for rating changes from other ViewModels (e.g., CharacterDetailViewModel)
        // This ensures search results refresh when ratings are made elsewhere
        .onReceive(NotificationCenter.default.publisher(for: .jokeRatingDidChange)) { _ in
            if !debouncedSearchText.isEmpty {
                performSearch(query: debouncedSearchText)
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 48, weight: .light))
                .foregroundStyle(.secondary)
                .scaleEffect(animateIcon ? 1.0 : 0.8)
                .rotationEffect(.degrees(animateIcon ? 0 : -10))
                .animation(
                    .spring(response: 0.6, dampingFraction: 0.5, blendDuration: 0)
                        .delay(0.1),
                    value: animateIcon
                )

            Text("Looking for a laugh?")
                .font(.title2)
                .fontWeight(.semibold)
                .foregroundStyle(.primary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear {
            animateIcon = true
        }
        .onDisappear {
            animateIcon = false
        }
    }

    private var noResultsState: some View {
        ContentUnavailableView.search(text: searchText)
    }

    private var resultsList: some View {
        ScrollView {
            LazyVStack(spacing: 16) {
                ForEach(searchResults) { joke in
                    JokeCardView(
                        joke: joke,
                        onCopy: { viewModel.copyJoke(joke) },
                        onRate: { rating in viewModel.rateJoke(joke, rating: rating) },
                        onSave: { viewModel.saveJoke(joke) },
                        onView: {},
                        counts: viewModel.counts(for: joke),
                        onLaugh: { isOn in viewModel.laugh(joke, isOn: isOn, surface: "feed_card") },
                        onNotFunny: { viewModel.toggleNotFunny(joke, surface: "feed_card") }
                    )
                }
            }
            .padding(.horizontal)
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
    }
}

// MARK: - Search

/// What a search looks through. `JokeViewModel.searchJokeIds` keeps one prepared string
/// per joke, so a keystroke is one pass over those, not four lowercased copies per joke.
enum JokeSearch {
    /// Never typed, so a match can't run from one part of a joke into the next
    private static let separator = "\u{1}"

    static func normalized(_ query: String) -> String {
        query.lowercased().trimmingCharacters(in: .whitespaces)
    }

    /// The joke's setup, punchline, teller and tags, lowercased, as UTF-8
    static func text(of joke: Joke) -> ContiguousArray<UInt8> {
        let text = ([joke.setup, joke.punchline, joke.character ?? ""] + (joke.tags ?? []))
            .joined(separator: separator)
            .lowercased()
        return ContiguousArray(text.utf8)
    }

    /// True when `text` (from `text(of:)`) has `query` (from `normalized`) in it
    static func matches(_ text: ContiguousArray<UInt8>, query: String, queryBytes: ContiguousArray<UInt8>) -> Bool {
        // Plain letters and digits compare byte for byte. Accented text can be spelled
        // more than one way, so it is compared as text.
        guard query.utf8.allSatisfy({ $0 < 0x80 }) else {
            return String(decoding: text, as: UTF8.self).contains(query)
        }
        return text.withUnsafeBytes { haystack in
            queryBytes.withUnsafeBytes { needle in
                memmem(haystack.baseAddress, haystack.count, needle.baseAddress, needle.count) != nil
            }
        }
    }
}

#Preview {
    NavigationStack {
        SearchView(viewModel: JokeViewModel())
            .navigationTitle("Search")
            .navigationBarTitleDisplayMode(.inline)
    }
}
