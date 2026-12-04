import SwiftUI
import WidgetKit
import Combine

@MainActor
final class JokeViewModel: ObservableObject {
    @Published var jokes: [Joke] = [] {
        didSet {
            // Any change can alter what the lists hold; only a change to which jokes
            // there are, or their order, alters the index, topics and search text
            lists = nil
            if !isEditingInPlace { catalogFacts = nil }
        }
    }
    @Published var selectedCategory: JokeCategory? = nil
    @Published var isLoading = false
    @Published var isRefreshing = false
    @Published var copiedJokeId: UUID?

    /// True until Home is ready to be seen; the splash waits on it. Never waits on the
    /// network for longer than `launchNetworkBudget`.
    @Published var isInitialLoading = true

    /// True on a first launch until the whole catalog has downloaded. Until then the feed
    /// holds only the starter jokes shipped with the app, so its end isn't the end.
    @Published private(set) var isDownloadingCatalog = false

    /// True when the feed on screen began as the starter jokes. Whatever depends on the
    /// whole catalog and would push cards down when it arrives (the in-season shortcut)
    /// waits for the next fresh feed.
    @Published private(set) var isStarterFeed = false

    /// True until this launch knows today's joke of the day. Home holds its place with
    /// a placeholder so the cards below don't get pushed down when it arrives.
    @Published private(set) var isLoadingJokeOfTheDay = true

    /// True when there is nothing to show yet and jokes are on the way (only if the
    /// starter jokes are missing). Home shows its skeleton instead of an empty feed.
    var isLoadingFirstFeed: Bool {
        jokes.isEmpty && (isInitialLoading || isDownloadingCatalog)
    }

    /// Network monitor for detecting actual connectivity status
    private let networkMonitor = NetworkMonitor.shared

    /// Indicates if we're currently offline based on actual network connectivity
    @Published private(set) var isOffline = false

    /// Goes up each time the feed is put in a new order (launch, pull-to-refresh, coming
    /// back after a while), so the feed view can return to the top
    @Published private(set) var feedGeneration = 0

    private let storage = LocalStorageService.shared
    private let sharedStorage = SharedStorageService.shared
    private let firestoreService = FirestoreService.shared
    private let catalog = JokeCatalogService.shared
    private var copyTask: Task<Void, Never>?
    private var initialLoadTask: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()

    /// When the view model was created
    private let launchedAt = Date()

    /// How long after launch Home waits for the network before it shows what's on the
    /// device. On a normal connection the answers arrive sooner, behind the splash.
    private let launchNetworkBudget: TimeInterval = 1.5

    /// When the app last went to the background
    private var lastBackgroundedAt: Date?

    /// Coming back after this long counts as a new visit and gets a fresh feed
    private let freshFeedInterval: TimeInterval = 30 * 60

    // MARK: - Lists Worked Out From `jokes`

    // Views read these lists every time they redraw, several times each. Working them
    // out is a pass over the whole catalog, so each is worked out once and kept until
    // `jokes` changes (or the day does, since a holiday's season can start or end).

    /// Lists that hold jokes, so any change to a joke (a rating, a save) clears them
    private struct Lists {
        var filtered: [JokeCategory?: [Joke]] = [:]
        var withoutJokeOfTheDay: (category: JokeCategory?, jokeId: UUID, jokes: [Joke])?
        var saved: [Joke]?
        let goodUntil: Date
    }

    /// What depends only on which jokes are in `jokes` and in what order
    private struct CatalogFacts {
        var indexByKey: [String: Int]?
        var topics: [(topic: JokeTopic, count: Int)]?
        var topicCounts: [String: Int]?
        var searchText: [ContiguousArray<UInt8>]?
        let goodUntil: Date
    }

    private var lists: Lists?
    private var catalogFacts: CatalogFacts?

    /// True while one joke's rating or saved state is being set: the index, topic
    /// counts and search text stay good
    private var isEditingInPlace = false

    private static func endOfToday() -> Date {
        let now = Date()
        return Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now)) ?? now.addingTimeInterval(3600)
    }

    private func currentLists() -> Lists {
        if let lists, Date() < lists.goodUntil { return lists }
        let fresh = Lists(goodUntil: Self.endOfToday())
        lists = fresh
        return fresh
    }

    private func currentFacts() -> CatalogFacts {
        if let catalogFacts, Date() < catalogFacts.goodUntil { return catalogFacts }
        let fresh = CatalogFacts(goodUntil: Self.endOfToday())
        catalogFacts = fresh
        return fresh
    }

    /// Sets one joke's rating or saved state without throwing away what doesn't depend on it
    private func editJoke(at index: Int, _ change: (inout Joke) -> Void) {
        isEditingInPlace = true
        change(&jokes[index])
        isEditingInPlace = false
    }

    /// Where each joke is in `jokes`, by Firestore ID (by `id` for a joke without one)
    private var indexByKey: [String: Int] {
        if let index = currentFacts().indexByKey { return index }
        var index: [String: Int] = [:]
        index.reserveCapacity(jokes.count)
        for (position, joke) in jokes.enumerated() {
            let key = joke.firestoreId ?? joke.id.uuidString
            if index[key] == nil { index[key] = position }
        }
        catalogFacts?.indexByKey = index
        return index
    }

    /// Where this joke is in `jokes`: matched by Firestore ID, or by `id` when either
    /// side has none
    private func index(of joke: Joke) -> Int? {
        if let id = joke.firestoreId, let index = indexByKey[id] { return index }
        return jokes.firstIndex {
            if let id = joke.firestoreId, let otherId = $0.firestoreId { return id == otherId }
            return $0.id == joke.id
        }
    }

    private func index(firestoreId: String?, jokeId: UUID?) -> Int? {
        if let firestoreId, let index = indexByKey[firestoreId] { return index }
        return jokes.firstIndex {
            if let firestoreId, let otherId = $0.firestoreId { return firestoreId == otherId }
            if let jokeId { return $0.id == jokeId }
            return false
        }
    }

    /// The jokes with these IDs (Firestore ID, or `id` for a joke without one), in the
    /// IDs' order, as they are now: ratings and saves included
    func jokes(withIds ids: [String]) -> [Joke] {
        let index = indexByKey
        return ids.compactMap { id in index[id].map { jokes[$0] } }
    }

    /// The feed. `jokes` is already in fresh-first order (see `showFreshFeed`), and that
    /// order holds until the next fresh feed so nothing moves while the person scrolls.
    var filteredJokes: [Joke] {
        filteredJokes(ofType: selectedCategory)
    }

    private func filteredJokes(ofType category: JokeCategory?) -> [Joke] {
        if let kept = currentLists().filtered[category] { return kept }

        // MARK: - Seasonal Content Ranking
        // Holiday jokes outside their season (see `Joke.isOutOfSeason`) go to the bottom
        let now = Date()
        var inSeason: [Joke] = []
        var outOfSeason: [Joke] = []
        inSeason.reserveCapacity(jokes.count)
        for joke in jokes where category == nil || joke.category == category {
            if joke.isOutOfSeason(on: now) {
                outOfSeason.append(joke)
            } else {
                inSeason.append(joke)
            }
        }
        let result = inSeason + outOfSeason
        lists?.filtered[category] = result
        return result
    }

    /// The feed without one joke: Home shows the joke of the day in its own card
    func filteredJokes(without joke: Joke) -> [Joke] {
        if let kept = currentLists().withoutJokeOfTheDay, kept.category == selectedCategory, kept.jokeId == joke.id {
            return kept.jokes
        }
        let result = filteredJokes.filter { $0.id != joke.id }
        lists?.withoutJokeOfTheDay = (selectedCategory, joke.id, result)
        return result
    }

    /// The Home feed's order with no joke-type filter: what follows a joke opened
    /// full screen from outside a list
    var homeFeedOrder: [Joke] {
        filteredJokes(ofType: nil)
    }

    // Jokes that have been saved by the user (sorted by most recently saved)
    var savedJokes: [Joke] {
        if let kept = currentLists().saved { return kept }

        let timestamps = storage.savedTimestamps()
        let result = jokes
            .filter { $0.isSaved }
            .map { joke in (joke: joke, savedAt: timestamps[joke.firestoreId ?? joke.id.uuidString] ?? 0) }
            .sorted { $0.savedAt > $1.savedAt }  // Most recently saved first
            .map(\.joke)
        lists?.saved = result
        return result
    }

    // MARK: - Topics

    /// The topics worth showing, with how many jokes each has (see `JokeTopic.browsable`)
    var browsableTopics: [(topic: JokeTopic, count: Int)] {
        if let kept = currentFacts().topics { return kept }
        let topics = JokeTopic.browsable(in: jokes)
        catalogFacts?.topics = topics
        return topics
    }

    /// Joke counts for the topics that have a page, by topic ID
    var topicJokeCounts: [String: Int] {
        if let kept = currentFacts().topicCounts { return kept }
        var counts: [String: Int] = [:]
        for entry in browsableTopics {
            counts[entry.topic.id] = entry.count
        }
        catalogFacts?.topicCounts = counts
        return counts
    }

    /// The topic to feature on Home right now, if a seasonal one is in season and has enough jokes
    var inSeasonTopic: (topic: JokeTopic, count: Int)? {
        let now = Date()
        return browsableTopics.first { $0.topic.isInSeason(now) }
    }

    // MARK: - Search

    /// Firestore IDs of the jokes matching `query`, most popular first
    func searchJokeIds(matching query: String) -> [String] {
        let needle = JokeSearch.normalized(query)
        guard !needle.isEmpty else { return [] }

        let searchText: [ContiguousArray<UInt8>]
        if let kept = currentFacts().searchText {
            searchText = kept
        } else {
            searchText = jokes.map(JokeSearch.text(of:))
            catalogFacts?.searchText = searchText
        }

        let needleBytes = ContiguousArray(needle.utf8)
        var matches: [Joke] = []
        for (index, text) in searchText.enumerated() where JokeSearch.matches(text, query: needle, queryBytes: needleBytes) {
            matches.append(jokes[index])
        }
        return matches
            .sorted { $0.popularityScore > $1.popularityScore }
            .compactMap { $0.firestoreId }
    }

    /// Sort jokes by rating timestamp (most recently rated first)
    private func sortByRatingTimestamp(_ jokes: [Joke]) -> [Joke] {
        jokes.sorted { joke1, joke2 in
            let timestamp1 = storage.getRatingTimestamp(for: joke1.id, firestoreId: joke1.firestoreId) ?? 0
            let timestamp2 = storage.getRatingTimestamp(for: joke2.id, firestoreId: joke2.firestoreId) ?? 0
            return timestamp1 > timestamp2  // Most recent first
        }
    }

    /// The cached joke of the day firestoreId - used to match Firebase jokes
    /// This is persisted across app/widget via SharedStorageService
    @Published private(set) var jokeOfTheDayId: String?

    /// Cached joke data from shared storage (used as fallback if joke not in array)
    private var cachedJokeOfTheDayData: SharedJokeOfTheDay?

    /// Joke of the Day - sourced from shared storage to ensure consistency with widget
    /// Uses firestoreId for lookup to properly match Firebase jokes
    var jokeOfTheDay: Joke? {
        guard let id = jokeOfTheDayId else { return nil }

        // First, try to find the joke in our array by firestoreId
        if let index = indexByKey[id], jokes[index].firestoreId == id {
            return jokes[index]
        }

        // Fallback: reconstruct from shared storage data
        // This handles the case where the saved joke isn't in our jokes array yet
        if let sharedJoke = cachedJokeOfTheDayData {
            let category = JokeCategory(rawValue: sharedJoke.category ?? "") ?? .dadJoke
            let jokeId = UUID(uuidString: sharedJoke.id) ?? UUID()
            var joke = Joke(
                id: jokeId,
                category: category,
                setup: sharedJoke.setup,
                punchline: sharedJoke.punchline,
                firestoreId: sharedJoke.firestoreId,
                character: sharedJoke.character
            )
            // Apply any saved user rating and save state from local storage
            joke.userRating = storage.getRating(for: jokeId, firestoreId: sharedJoke.firestoreId)
            joke.isSaved = storage.isJokeSaved(firestoreId: sharedJoke.firestoreId ?? jokeId.uuidString)
            return joke
        }

        return nil
    }

    /// Fetch the joke of the day from Firebase
    /// First tries to get the designated joke for today from daily_jokes collection,
    /// falls back to a random joke if no designated joke exists
    private func fetchJokeOfTheDayFromFirebase() async -> Joke? {
        do {
            // First, try to fetch the designated joke of the day for today
            if let designatedJoke = try await firestoreService.fetchJokeOfTheDay() {
                return designatedJoke
            }

            // Fallback to a random joke if no designated joke for today
            return try await firestoreService.fetchRandomJoke()
        } catch {
            print("Failed to fetch joke of the day from Firebase: \(error)")
            // Fallback to local jokes if Firebase fetch fails
            return randomInSeasonJoke(from: jokes)
        }
    }

    /// A joke to stand in as joke of the day when Firestore can't name one.
    /// Same off-season exclusion as `FirestoreService.fetchRandomJoke()`.
    private func randomInSeasonJoke(from jokes: [Joke]) -> Joke? {
        let inSeason = jokes.filter { !$0.isOutOfSeason() }
        return (inSeason.isEmpty ? jokes : inSeason).randomElement()
    }

    init() {
        // Subscribe to network connectivity changes
        networkMonitor.$isConnected
            .receive(on: DispatchQueue.main)
            .sink { [weak self] isConnected in
                withAnimation(.easeInOut(duration: 0.3)) {
                    self?.isOffline = !isConnected
                }
                if isConnected { self?.downloadCatalogIfMissing() }
            }
            .store(in: &cancellables)

        // Listen for rating changes from other ViewModels (e.g., CharacterDetailViewModel)
        // This ensures the Me tab updates when ratings are made in character views
        NotificationCenter.default.publisher(for: .jokeRatingDidChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                self?.handleRatingNotification(notification)
            }
            .store(in: &cancellables)

        // Listen for save changes from other ViewModels (e.g., CharacterDetailViewModel)
        // This ensures the Me tab updates when saves are made in character views
        NotificationCenter.default.publisher(for: .jokeSaveDidChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                self?.handleSaveNotification(notification)
            }
            .store(in: &cancellables)

        // A finished share bumps the joke's share count on screen
        NotificationCenter.default.publisher(for: .jokeShareDidComplete)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let self, let id = notification.userInfo?["firestoreId"] as? String else { return }
                let joke = self.jokes(withIds: [id]).first ?? self.jokeOfTheDay ?? self.linkedJoke
                var counts = self.liveCounts[id] ?? JokeCounts(laughs: joke?.likes ?? 0, shares: joke?.shares ?? 0, horribles: joke?.dislikes ?? 0)
                counts.shares += 1
                self.liveCounts[id] = counts
            }
            .store(in: &cancellables)

        // A feed left in the background goes stale: coming back later should feel like a new visit
        NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.lastBackgroundedAt = Date()
                self?.storage.saveImpressionsNow()
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.showFreshFeedIfBackFromLongBreak()
                self?.downloadCatalogIfMissing()
            }
            .store(in: &cancellables)

        // Set initial offline state
        isOffline = networkMonitor.isOffline

        // Load joke of the day from storage immediately (lightweight)
        loadJokeOfTheDayFromStorage()

        // Start async content loading - doesn't block the main thread
        initialLoadTask = Task {
            await loadInitialContentAsync()
        }
    }

    /// Handle rating change notifications from other ViewModels
    private func handleRatingNotification(_ notification: Notification) {
        guard let userInfo = notification.userInfo,
              let rating = userInfo["rating"] as? Int else { return }

        let firestoreId = userInfo["firestoreId"] as? String
        let jokeId = userInfo["jokeId"] as? UUID
        let jokeData = userInfo["jokeData"] as? Data

        // Find and update the joke in our array
        let jokeIndex = index(firestoreId: firestoreId, jokeId: jokeId)

        if let index = jokeIndex {
            // Joke exists in array - update its rating
            editJoke(at: index) { $0.userRating = rating == 0 ? nil : rating }
        } else if rating != 0, let data = jokeData {
            // Joke not in array and rating is being set (not cleared)
            // Decode the joke from notification data and add it to the array
            // This ensures jokes rated in character views appear in the Me tab
            if var joke = try? JSONDecoder().decode(Joke.self, from: data) {
                joke.userRating = rating
                jokes.append(joke)
            }
        }
    }

    // MARK: - Fresh Feed

    /// Marks a joke as seen (its card was on screen). Takes effect in the next fresh feed.
    func markJokeImpression(_ joke: Joke) {
        storage.markImpression(firestoreId: joke.firestoreId)
    }

    /// Marks a joke as opened (punchline revealed). Takes effect in the next fresh feed,
    /// where it drops below everything not yet opened.
    func markJokeViewed(_ joke: Joke) {
        storage.markViewed(firestoreId: joke.firestoreId)
    }

    /// A topic's jokes, the ones this person hasn't seen first. Uses what has been seen
    /// up to now, so jokes scrolled past on Home earlier in this visit drop down here.
    func freshFirstJokes(in topic: JokeTopic) -> [Joke] {
        freshFirst(jokes.filter { topic.contains($0) })
    }

    /// Every joke of one type, the ones this person hasn't seen first
    func freshFirstJokes(ofType category: JokeCategory) -> [Joke] {
        freshFirst(jokes.filter { $0.category == category })
    }

    private func freshFirst(_ subset: [Joke]) -> [Joke] {
        let ordered = JokeFeedOrdering.freshFirst(
            subset,
            seenOrder: storage.getImpressionOrder(),
            ratedIds: storage.getRatedJokeIdsFast(),
            viewedIds: storage.getViewedIdsFast()
        )

        // Holiday jokes outside their season go last, so Food doesn't open on Halloween
        // jokes in November. On a holiday's own page every joke is in the same boat,
        // so the order is unchanged.
        let now = Date()
        return ordered.filter { !$0.isOutOfSeason(on: now) } + ordered.filter { $0.isOutOfSeason(on: now) }
    }

    /// Puts the feed in a new order: jokes this person hasn't seen first.
    /// Only call when the person isn't mid-scroll (launch, pull-to-refresh, back after a while).
    private func showFreshFeed(from catalogJokes: [Joke]) {
        storage.beginImpressionSession()

        let ordered = JokeFeedOrdering.freshFirst(
            applyingUserState(to: catalogJokes),
            seenOrder: storage.getImpressionOrder(),
            ratedIds: storage.getRatedJokeIdsFast(),
            viewedIds: storage.getViewedIdsFast()
        )

        jokes = ordered
        isStarterFeed = false
        feedGeneration += 1
        // Siri and the widget shouldn't tell a Halloween joke in November either
        let now = Date()
        updateSharedCaches(from: ordered.filter { !$0.isOutOfSeason(on: now) })
    }

    /// Takes in catalog changes without moving anything the person may be looking at:
    /// edited jokes update in place, new ones go after everything already in the feed.
    private func mergeCatalogKeepingOrder(_ catalogJokes: [Joke]) {
        var freshById: [String: Joke] = [:]
        freshById.reserveCapacity(catalogJokes.count)
        for joke in applyingUserState(to: catalogJokes) {
            if let id = joke.firestoreId { freshById[id] = joke }
        }

        var merged: [Joke] = []
        var shownIds = Set<String>()
        for joke in jokes {
            guard let id = joke.firestoreId else {
                merged.append(joke)
                continue
            }
            // A joke no longer in the catalog was deleted
            if let fresh = freshById[id], shownIds.insert(id).inserted {
                merged.append(fresh)
            }
        }
        // The rest are below anything on screen, so they can take their fresh-first order now
        let added = catalogJokes.compactMap { joke -> Joke? in
            guard let id = joke.firestoreId, shownIds.insert(id).inserted else { return nil }
            return freshById[id]
        }
        jokes = merged + freshFirst(added)
    }

    /// Ratings and saves live in local storage, not in the catalog
    private func applyingUserState(to jokes: [Joke]) -> [Joke] {
        // One read for the whole list, not two per joke
        let (ratings, savedIds) = storage.ratingsAndSavedIds()
        return jokes.map { joke in
            let key = joke.firestoreId ?? joke.id.uuidString
            var mutableJoke = joke
            mutableJoke.userRating = ratings[key]
            mutableJoke.isSaved = savedIds.contains(key)
            return mutableJoke
        }
    }

    /// Brings the on-device catalog up to date.
    /// - Returns: The catalog when it changed; nil when nothing changed or Firestore couldn't be reached
    private func syncCatalog() async -> [Joke]? {
        guard !networkMonitor.isOffline else { return nil }
        do {
            return try await catalog.sync() ? catalog.jokes : nil
        } catch {
            print("Catalog sync error: \(error)")
            return nil
        }
    }

    private func showFreshFeedIfBackFromLongBreak() {
        guard let lastBackgroundedAt,
              Date().timeIntervalSince(lastBackgroundedAt) >= freshFeedInterval,
              !isInitialLoading else { return }
        self.lastBackgroundedAt = nil

        Task {
            await refresh()
        }
    }

    // MARK: - Initial Load

    /// Load content on app start: what's on the device first, then what the network has.
    /// Home never waits on the network for more than `launchNetworkBudget`: a first launch
    /// opens on the starter jokes shipped with the app, a later one on the saved catalog.
    /// This is fully async to avoid blocking the main thread during startup
    private func loadInitialContentAsync() async {
        // PHASE 0: Run one-time migrations (gated by UserDefaults flags)
        // Must run before memory cache preload so cache loads already-migrated data
        storage.migrateRatingsToBinaryIfNeeded()
        storage.migrateRatedToSavedIfNeeded()

        // PHASE 1: Preload memory cache for fast sorting (critical for performance)
        await storage.preloadMemoryCacheAsync()

        // PHASE 2: Show what's on the device (renders behind splash)
        var local = await catalog.loadFromDisk()
        let hasSavedCatalog = !local.isEmpty
        if !hasSavedCatalog {
            // First launch, or first launch after updating from a version without a catalog:
            // whatever an older version cached, else the starter jokes
            let legacy = await storage.loadAllCachedJokesAsync()
            local = legacy.isEmpty ? catalog.starterJokes() : legacy
            isDownloadingCatalog = true
        }
        if !local.isEmpty {
            showFreshFeed(from: local)
            isStarterFeed = !hasSavedCatalog
        }

        // PHASE 3: Ask for the catalog (all of it on a first launch, what changed since the
        // last sync otherwise) and today's joke of the day, and give both a moment to answer
        let sync = Task { await self.syncCatalog() != nil }
        let jokeOfTheDay = Task {
            await self.initializeJokeOfTheDayAsync()
            withAnimation(.easeOut(duration: 0.25)) { self.isLoadingJokeOfTheDay = false }
        }
        let deadline = launchedAt.addingTimeInterval(launchNetworkBudget)

        let catalogChanged = await result(of: sync, by: deadline)
        if catalogChanged == true {
            // Still behind the splash, so the whole feed can take its fresh-first order
            showFreshFeed(from: catalog.jokes)
        }
        if catalogChanged != nil {
            finishFirstDownload(succeeded: catalogChanged == true && !hasSavedCatalog)
        }
        _ = await result(of: jokeOfTheDay, by: deadline)

        isInitialLoading = false

        // PHASE 4: Slow connection, and the person may be reading by now. The catalog
        // goes in without moving any card already in the feed.
        if catalogChanged == nil {
            let changed = await sync.value
            if changed { takeInLateCatalog() }
            finishFirstDownload(succeeded: changed && !hasSavedCatalog)
        }
    }

    /// Adds a catalog that arrived after Home was shown, without moving any card in the feed
    private func takeInLateCatalog() {
        if jokes.isEmpty {
            withAnimation(.easeOut(duration: 0.25)) { showFreshFeed(from: catalog.jokes) }
        } else {
            mergeCatalogKeepingOrder(catalog.jokes)
        }
    }

    /// A first launch whose download failed (no connection, or it dropped) is left with the
    /// starter jokes. Tries again when the connection comes back or the app is reopened,
    /// instead of leaving it to the next launch.
    private func downloadCatalogIfMissing() {
        guard !isInitialLoading, !isDownloadingCatalog, !isRefreshing,
              catalog.jokes.isEmpty, !networkMonitor.isOffline else { return }
        isDownloadingCatalog = true

        Task {
            let downloaded = await syncCatalog() != nil
            if downloaded { takeInLateCatalog() }
            finishFirstDownload(succeeded: downloaded)
        }
    }

    private func finishFirstDownload(succeeded: Bool) {
        isDownloadingCatalog = false
        // The small per-category cache older versions kept is no longer needed
        if succeeded { storage.clearCache() }
    }

    /// What `task` returned, or nil if it hasn't finished by `deadline` (it keeps running)
    private func result<T: Sendable>(of task: Task<T, Never>, by deadline: Date) async -> T? {
        // Not a task group: a group waits for all its children before returning,
        // and waiting on `task.value` can't be cancelled
        let (answers, continuation) = AsyncStream<T?>.makeStream()
        Task { continuation.yield(await task.value) }
        Task {
            try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
            continuation.yield(nil)
        }
        for await answer in answers {
            return answer
        }
        return nil
    }

    /// Initialize joke of the day from shared storage only (sync)
    /// Use this for initial load from cache
    private func loadJokeOfTheDayFromStorage() {
        if let savedJoke = sharedStorage.loadJokeOfTheDay() {
            // Use firestoreId for lookup if available, otherwise fall back to id
            jokeOfTheDayId = savedJoke.firestoreId ?? savedJoke.id
            cachedJokeOfTheDayData = savedJoke
        }
    }

    /// Async version: Initialize joke of the day - checks storage first, fetches from Firebase if needed
    /// Call this from async contexts to avoid spawning unnecessary Tasks
    private func initializeJokeOfTheDayAsync() async {
        // First, check if we have a valid joke of the day saved from today
        if !sharedStorage.needsUpdate(), let savedJoke = sharedStorage.loadJokeOfTheDay() {
            // Use firestoreId for lookup - this properly matches Firebase jokes
            jokeOfTheDayId = savedJoke.firestoreId ?? savedJoke.id
            // Cache the full joke data for fallback reconstruction
            cachedJokeOfTheDayData = savedJoke
            if let jokeOfTheDay { refreshCounts(for: jokeOfTheDay) }
            return
        }

        // No saved joke for today - fetch from Firebase
        await fetchAndSaveJokeOfTheDay()
    }

    /// Fetch a new joke of the day from Firebase and save it
    private func fetchAndSaveJokeOfTheDay() async {
        guard let newJoke = await fetchJokeOfTheDayFromFirebase() else { return }

        // Use firestoreId for storage - this is the actual Firebase document ID
        let jokeIdentifier = newJoke.firestoreId ?? newJoke.id.uuidString

        // Save and sync to widget
        jokeOfTheDayId = jokeIdentifier
        saveJokeOfTheDayToWidget(newJoke)
        liveCounts[jokeIdentifier] = JokeCounts(laughs: newJoke.likes, shares: newJoke.shares, horribles: newJoke.dislikes)

        // Also cache the data locally for fallback
        cachedJokeOfTheDayData = SharedJokeOfTheDay(
            id: newJoke.id.uuidString,
            setup: newJoke.setup,
            punchline: newJoke.punchline,
            category: newJoke.category.rawValue,
            firestoreId: newJoke.firestoreId,
            character: newJoke.character
        )
    }

    /// Save a specific joke as the joke of the day to shared storage
    private func saveJokeOfTheDayToWidget(_ joke: Joke) {
        let sharedJoke = SharedJokeOfTheDay(
            id: joke.id.uuidString,
            setup: joke.setup,
            punchline: joke.punchline,
            category: joke.category.rawValue,
            firestoreId: joke.firestoreId,
            character: joke.character
        )

        sharedStorage.saveJokeOfTheDay(sharedJoke)
        WidgetCenter.shared.reloadTimelines(ofKind: "JokeOfTheDayWidget")

        // Update the daily notification with the new joke content
        NotificationManager.shared.scheduleJokeOfTheDayNotification()
    }

    // MARK: - Refresh

    /// Pull-to-refresh, and coming back after a long break: pick up new jokes, then put
    /// the feed in a new fresh-first order. Jokes seen since the last order drop down.
    func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true

        _ = await syncCatalog()

        let source = catalog.jokes.isEmpty ? jokes : catalog.jokes
        if !source.isEmpty {
            showFreshFeed(from: source)
        }

        // Fetches a new joke of the day if the saved one is from another day
        await initializeJokeOfTheDayAsync()

        isRefreshing = false
    }

    // MARK: - Laughs and Counts

    /// Laugh and share counts fetched or changed this session, by Firestore ID.
    /// Kept apart from `jokes` so a catalog merge can't put stale counts back.
    @Published private(set) var liveCounts: [String: JokeCounts] = [:]

    /// A joke opened from a shared link that isn't in the catalog on this device yet
    @Published private(set) var linkedJoke: Joke?

    func counts(for joke: Joke) -> JokeCounts {
        if let id = joke.firestoreId, let live = liveCounts[id] { return live }
        return JokeCounts(laughs: joke.likes, shares: joke.shares, horribles: joke.dislikes)
    }

    /// Reads a joke's current counts from Firestore. Called for the Joke of the Day
    /// and whenever a joke is opened full screen.
    func refreshCounts(for joke: Joke) {
        guard let id = joke.firestoreId, !networkMonitor.isOffline else { return }
        Task {
            guard let fresh = try? await firestoreService.fetchJokeCounts(jokeId: id) else { return }
            liveCounts[id] = fresh
        }
    }

    /// Laugh is the Hilarious rating; turning it off clears the rating.
    func laugh(_ joke: Joke, isOn: Bool, surface: String) {
        if isOn {
            let jokeId = joke.firestoreId ?? joke.id.uuidString
            let character = joke.character ?? "unknown"
            Task.detached { AnalyticsService.shared.logJokeLaughed(jokeId: jokeId, character: character, surface: surface) }
        }
        rateJoke(joke, rating: isOn ? 5 : 0)
    }

    /// Not funny is the Horrible rating; tapping it again takes the vote back.
    func toggleNotFunny(_ joke: Joke, surface: String) {
        let turningOn = joke.userRating != 1
        if turningOn {
            let jokeId = joke.firestoreId ?? joke.id.uuidString
            let character = joke.character ?? "unknown"
            Task.detached { AnalyticsService.shared.logJokeNotFunny(jokeId: jokeId, character: character, surface: surface) }
        }
        rateJoke(joke, rating: turningOn ? 1 : 0)
    }

    /// Moves the Hilarious and Horrible counts when a rating change adds or removes a vote
    private func applyLikesDelta(for joke: Joke, previousRating: Int?, newRating: Int?) {
        let likes = JokeEngagement.likesDelta(previousRating: previousRating, newRating: newRating)
        let dislikes = JokeEngagement.dislikesDelta(previousRating: previousRating, newRating: newRating)
        guard likes != 0 || dislikes != 0, let id = joke.firestoreId else { return }
        var counts = counts(for: joke)
        counts.laughs = max(counts.laughs + likes, 0)
        counts.horribles = max(counts.horribles + dislikes, 0)
        liveCounts[id] = counts
        Task {
            try? await firestoreService.adjustJokeLikes(jokeId: id, by: likes)
            try? await firestoreService.adjustJokeDislikes(jokeId: id, by: dislikes)
        }
    }

    /// The freshest copy of a joke: its rating and saved state as they are now
    func joke(matching joke: Joke) -> Joke? {
        if let index = index(of: joke) {
            return jokes[index]
        }
        if let jokeOfTheDay, jokeOfTheDay.id == joke.id || (joke.firestoreId != nil && jokeOfTheDay.firestoreId == joke.firestoreId) {
            return jokeOfTheDay
        }
        return nil
    }

    /// The joke a shared link points at: from the catalog on the device when it's
    /// there, otherwise straight from Firestore. Nil when there is no such joke.
    func jokeForLink(firestoreId: String) async -> Joke? {
        if let local = jokes(withIds: [firestoreId]).first ?? catalog.jokes.first(where: { $0.firestoreId == firestoreId }) {
            return applyingUserState(to: [local]).first
        }
        guard let fetched = try? await firestoreService.fetchJoke(byId: firestoreId) else { return nil }
        let joke = applyingUserState(to: [fetched]).first
        linkedJoke = joke
        return joke
    }

    // MARK: - Ratings

    func rateJoke(_ joke: Joke, rating: Int) {
        HapticManager.shared.selection()

        // Find joke index using firestoreId (stable) or fallback to UUID
        // This handles cases where jokes array was refreshed and UUIDs changed
        let jokeIndex = index(of: joke)

        applyLikesDelta(
            for: joke,
            previousRating: jokeIndex.map { jokes[$0].userRating } ?? joke.userRating,
            newRating: rating == 0 ? nil : min(max(rating, 1), 5)
        )

        if rating == 0 {
            storage.removeRating(for: joke.id, firestoreId: joke.firestoreId)
            if let index = jokeIndex {
                editJoke(at: index) { $0.userRating = nil }
            }
        } else {
            let clampedRating = min(max(rating, 1), 5)
            let ratingName = clampedRating == 5 ? "hilarious" : "horrible"
            let analyticsJokeId = joke.firestoreId ?? joke.id.uuidString
            let analyticsCharacter = joke.character ?? "unknown"
            Task.detached { AnalyticsService.shared.logJokeRated(jokeId: analyticsJokeId, character: analyticsCharacter, rating: ratingName) }
            storage.saveRating(for: joke.id, firestoreId: joke.firestoreId, rating: clampedRating)
            let previousRating = jokeIndex.map { jokes[$0].userRating } ?? joke.userRating
            if let index = jokeIndex {
                editJoke(at: index) { $0.userRating = clampedRating }
            } else {
                // Joke not in array (e.g., Joke of the Day from cache)
                // Add it to the array so it appears in the Me tab and triggers UI update
                var mutableJoke = joke
                mutableJoke.userRating = clampedRating
                jokes.append(mutableJoke)
            }

            // A joke newly rated Hilarious counts toward asking for an App Store rating
            if ReviewPromptService.isPositive(clampedRating), !ReviewPromptService.isPositive(previousRating) {
                ReviewPromptService.shared.recordPositiveRating()
            }

            // Sync rating to Firestore if we have a Firestore ID
            if let firestoreId = joke.firestoreId {
                Task {
                    do {
                        try await firestoreService.updateJokeRating(jokeId: firestoreId, rating: clampedRating)

                        // Log rating event for weekly rankings (only for hilarious=5 or horrible=1)
                        if clampedRating == 1 || clampedRating == 5 {
                            let deviceId = storage.getDeviceId()
                            try await firestoreService.logRatingEvent(
                                jokeId: firestoreId,
                                rating: clampedRating,
                                deviceId: deviceId
                            )
                        }
                    } catch {
                        print("Failed to sync rating to Firestore: \(error)")
                    }
                }
            }
        }
    }

    // MARK: - Saving

    /// Toggle save state for a joke
    func saveJoke(_ joke: Joke) {
        HapticManager.shared.lightTap()

        let key = joke.firestoreId ?? joke.id.uuidString
        let currentlySaved = storage.isJokeSaved(firestoreId: key)

        // Toggle save state in storage
        if currentlySaved {
            storage.unsaveJoke(firestoreId: key)
        } else {
            storage.saveJoke(firestoreId: key)
        }

        // Update local state with animation
        let jokeIndex = index(of: joke)

        if let index = jokeIndex {
            withAnimation { editJoke(at: index) { $0.isSaved = !currentlySaved } }
        } else {
            // Joke not in array - add it
            var mutableJoke = joke
            mutableJoke.isSaved = !currentlySaved
            withAnimation { jokes.append(mutableJoke) }
        }

        // Post notification to sync with other ViewModels
        let updatedJoke: Joke
        if let index = jokeIndex {
            updatedJoke = jokes[index]
        } else {
            var mutableJoke = joke
            mutableJoke.isSaved = !currentlySaved
            updatedJoke = mutableJoke
        }

        let jokeData = try? JSONEncoder().encode(updatedJoke)
        NotificationCenter.default.post(
            name: .jokeSaveDidChange,
            object: nil,
            userInfo: [
                "jokeId": joke.id,
                "firestoreId": key,
                "isSaved": !currentlySaved,
                "jokeData": jokeData as Any
            ]
        )
    }

    /// Unsave a joke (dedicated method for swipe-to-delete in MeView)
    func unsaveJoke(_ joke: Joke) {
        let key = joke.firestoreId ?? joke.id.uuidString

        // Only unsave if currently saved
        guard storage.isJokeSaved(firestoreId: key) else { return }

        storage.unsaveJoke(firestoreId: key)

        // Update local state with animation
        if let index = index(of: joke) {
            withAnimation { editJoke(at: index) { $0.isSaved = false } }
        }

        // Post notification to sync with other ViewModels
        let jokeData = try? JSONEncoder().encode(joke)
        NotificationCenter.default.post(
            name: .jokeSaveDidChange,
            object: nil,
            userInfo: [
                "jokeId": joke.id,
                "firestoreId": key,
                "isSaved": false,
                "jokeData": jokeData as Any
            ]
        )
    }

    /// Handle save change notifications from other ViewModels
    private func handleSaveNotification(_ notification: Notification) {
        guard let userInfo = notification.userInfo,
              let isSaved = userInfo["isSaved"] as? Bool else { return }

        let firestoreId = userInfo["firestoreId"] as? String
        let jokeId = userInfo["jokeId"] as? UUID
        let jokeData = userInfo["jokeData"] as? Data

        // Find and update the joke in our array
        let jokeIndex = index(firestoreId: firestoreId, jokeId: jokeId)

        if let index = jokeIndex {
            // Joke exists in array - update its save state
            withAnimation { editJoke(at: index) { $0.isSaved = isSaved } }
        } else if isSaved, let data = jokeData {
            // Joke not in array and is being saved
            // Decode the joke from notification data and add it to the array
            if var joke = try? JSONDecoder().decode(Joke.self, from: data) {
                joke.isSaved = isSaved
                withAnimation { jokes.append(joke) }
            }
        }
    }

    // MARK: - Sharing

    /// Shares the joke's card image and its link (mrfunnyjokes.app/j/<id>)
    func shareJoke(_ joke: Joke, from surface: JokeShareService.Surface = .jokeSheet) {
        let jokeId = joke.firestoreId ?? joke.id.uuidString
        Task.detached { AnalyticsService.shared.logJokeShared(jokeId: jokeId, method: "share") }
        JokeShareService.shared.share(joke, from: surface)
    }

    func copyJoke(_ joke: Joke) {
        HapticManager.shared.success()
        let jokeId = joke.firestoreId ?? joke.id.uuidString
        Task.detached { AnalyticsService.shared.logJokeShared(jokeId: jokeId, method: "copy") }

        // Get character name from joke's character field, fallback to generic app name
        let characterName: String
        if let characterId = joke.character,
           let character = JokeCharacter.find(byId: characterId) {
            characterName = character.name
        } else {
            characterName = "Mr. Funny Jokes"
        }

        let text = joke.formattedTextForSharing(characterName: characterName)
        UIPasteboard.general.string = text
        JokeShareService.shared.countShare(of: joke)

        copiedJokeId = joke.id

        copyTask?.cancel()
        copyTask = Task { [weak self, jokeId = joke.id] in
            do {
                try await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                if self?.copiedJokeId == jokeId {
                    self?.copiedJokeId = nil
                }
            } catch {
                // Task was cancelled
            }
        }
    }

    // MARK: - Category Selection

    /// Filters the feed. The whole catalog is already in memory, so nothing is fetched.
    func selectCategory(_ category: JokeCategory?) {
        HapticManager.shared.lightTap()
        selectedCategory = category
    }

    // MARK: - Siri and Widget Caches

    /// Hands Siri and the widget a batch from the top of the feed, so they also lead
    /// with jokes this person hasn't seen. Both read these when they can't reach Firestore.
    private func updateSharedCaches(from jokes: [Joke]) {
        let sharedJokesForSiri = jokes.prefix(100).map { joke in
            SharedJoke(
                id: joke.firestoreId ?? joke.id.uuidString,
                setup: joke.setup,
                punchline: joke.punchline,
                character: joke.character,
                type: joke.category.rawValue
            )
        }
        sharedStorage.saveCachedJokesForSiri(Array(sharedJokesForSiri))

        let fallbackJokes = jokes.prefix(20).map { joke in
            SharedJokeOfTheDay(
                id: joke.id.uuidString,
                setup: joke.setup,
                punchline: joke.punchline,
                category: joke.category.rawValue,
                firestoreId: joke.firestoreId,
                character: joke.character,
                lastUpdated: Date()
            )
        }
        sharedStorage.saveFallbackJokes(Array(fallbackJokes))
    }
}

#if DEBUG
// MARK: - Benchmark Hooks

extension JokeViewModel {
    /// Rebuilds the feed from the catalog on the device, as a launch or pull-to-refresh does
    func benchmarkShowFreshFeed() { showFreshFeed(from: catalog.jokes) }

    /// Merges the catalog into the feed on screen, as a late download does
    func benchmarkMergeCatalog() { mergeCatalogKeepingOrder(catalog.jokes) }
}
#endif
