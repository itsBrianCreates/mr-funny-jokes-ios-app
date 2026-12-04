import Foundation

/// The whole joke catalog, kept on the device.
///
/// Feeds are built from this instead of from a "top N" Firestore query, which returned
/// the same jokes on every launch. The first sync downloads every joke; later syncs ask
/// only for documents whose `updated_at` moved, so a normal launch costs one small query.
/// A full download repeats weekly to drop deleted jokes and refresh rating counts.
///
/// A full download is one file (`JokeCatalogFile`, built daily by `functions/catalog.js`),
/// not a Firestore read per joke. Reading the whole collection is the fallback when the
/// file can't be used.
@MainActor
final class JokeCatalogService {
    static let shared = JokeCatalogService()

    /// Every joke in the catalog, in no particular order. Empty until loaded or synced.
    private(set) var jokes: [Joke] = []

    private let firestoreService = FirestoreService.shared

    /// Newest `updated_at` already in `jokes`
    private var cursor: FirestoreService.CatalogCursor?
    private var lastFullSync: Date?
    private var hasLoadedFromDisk = false
    private var syncTask: Task<Bool, Error>?

    private let fullSyncInterval: TimeInterval = 7 * 24 * 60 * 60

    private struct Snapshot: Codable {
        var jokes: [Joke]
        var cursor: FirestoreService.CatalogCursor?
        var lastFullSync: Date?
    }

    private init() {}

    // MARK: - Loading

    /// The catalog saved by the last sync. Reads the file once; later calls return from memory.
    func loadFromDisk() async -> [Joke] {
        guard !hasLoadedFromDisk else { return jokes }

        let url = Self.fileURL
        let snapshot = await Task.detached(priority: .userInitiated) { () -> Snapshot? in
            guard let data = try? Data(contentsOf: url) else { return nil }
            return try? JSONDecoder().decode(Snapshot.self, from: data)
        }.value

        // A sync may have finished while the file was being read; it is newer
        guard !hasLoadedFromDisk else { return jokes }
        hasLoadedFromDisk = true

        if let snapshot {
            jokes = snapshot.jokes
            cursor = snapshot.cursor
            lastFullSync = snapshot.lastFullSync
        }
        return jokes
    }

    // MARK: - Starter Jokes

    /// A few jokes shipped inside the app (`StarterJokes.json`), so a first launch has
    /// something to read while the catalog downloads. They are real catalog jokes with
    /// their Firestore IDs, so ratings and saves carry over once the catalog arrives.
    func starterJokes() -> [Joke] {
        guard let url = Bundle.main.url(forResource: "StarterJokes", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let starter = try? JSONDecoder().decode(StarterFile.self, from: data) else { return [] }
        return starter.jokes
    }

    private struct StarterFile: Decodable {
        var jokes: [Joke]
    }

    // MARK: - Syncing

    /// Brings the catalog up to date with Firestore.
    /// - Returns: True when `jokes` changed
    /// - Throws: When Firestore can't be reached; `jokes` is left as it was
    @discardableResult
    func sync() async throws -> Bool {
        if let syncTask {
            return try await syncTask.value
        }

        let task = Task { try await performSync() }
        syncTask = task
        defer { syncTask = nil }
        return try await task.value
    }

    private func performSync() async throws -> Bool {
        _ = await loadFromDisk()

        let fullSyncIsDue = lastFullSync.map { Date().timeIntervalSince($0) > fullSyncInterval } ?? true

        if jokes.isEmpty || fullSyncIsDue {
            let result = try await fetchWholeCatalog()
            // An empty answer is a broken read, not an empty catalog
            guard !result.jokes.isEmpty else { return false }
            jokes = result.jokes
            cursor = result.cursor
            lastFullSync = Date()

            // The file is rebuilt once a day: ask Firestore for what changed since.
            // If that fails the file's jokes still stand, and the next sync asks again.
            if result.isFromFile, let fileCursor = result.cursor,
               let newer = try? await firestoreService.fetchCatalog(updatedAfter: fileCursor) {
                merge(newer.jokes)
                cursor = newer.cursor ?? fileCursor
            }
            save()
            return true
        }

        guard let cursor else {
            // Catalog without a cursor can't ask "what changed"; the next sync starts over
            lastFullSync = nil
            return false
        }

        let result = try await firestoreService.fetchCatalog(updatedAfter: cursor)
        guard !result.jokes.isEmpty else { return false }

        merge(result.jokes)
        self.cursor = result.cursor ?? cursor
        save()
        return true
    }

    /// Edited jokes replace their old copy; new ones go on the end
    private func merge(_ changed: [Joke]) {
        guard !changed.isEmpty else { return }

        var indexById: [String: Int] = [:]
        for (index, joke) in jokes.enumerated() {
            if let id = joke.firestoreId { indexById[id] = index }
        }
        for joke in changed {
            if let id = joke.firestoreId, let index = indexById[id] {
                jokes[index] = joke
            } else {
                jokes.append(joke)
                if let id = joke.firestoreId { indexById[id] = jokes.count - 1 }
            }
        }
    }

    // MARK: - The Catalog File

    /// Where the whole catalog is published as one file
    private static var catalogFileURL: URL {
        #if DEBUG
        // `-catalogFileURL http://localhost:8787/catalog/jokes.json` points a debug build at
        // a file made by `node functions/catalog.js --synthetic 5000 --serve 8787`
        if let override = UserDefaults.standard.string(forKey: "catalogFileURL"), let url = URL(string: override) {
            return url
        }
        #endif
        return URL(string: "https://mrfunnyjokes.app/catalog/jokes.json")!
    }

    /// Every joke: from the catalog file, or one Firestore read per joke when the file
    /// can't be used (not published, unreachable, stale, or far smaller than what's here).
    private func fetchWholeCatalog() async throws -> (jokes: [Joke], cursor: FirestoreService.CatalogCursor?, isFromFile: Bool) {
        do {
            let file = try await JokeCatalogFile.download(from: Self.catalogFileURL, expectingAtLeast: jokes.count / 2)
            return (file.jokes, file.cursor, true)
        } catch {
            print("Catalog file not used, reading Firestore instead: \(error)")
            let result = try await firestoreService.fetchCatalog()
            return (result.jokes, result.cursor, false)
        }
    }

    // MARK: - Disk

    private static var fileURL: URL {
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return directory.appendingPathComponent("JokeCatalog.json")
    }

    private func save() {
        let snapshot = Snapshot(jokes: jokes, cursor: cursor, lastFullSync: lastFullSync)
        let url = Self.fileURL
        Task.detached(priority: .utility) {
            do {
                try FileManager.default.createDirectory(
                    at: url.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                try JSONEncoder().encode(snapshot).write(to: url, options: .atomic)
            } catch {
                print("Failed to save joke catalog: \(error)")
            }
        }
    }
}

// MARK: - Catalog File

/// The whole catalog as one download, written by `functions/catalog.js`.
/// Each joke carries its Firestore fields under their Firestore names.
struct JokeCatalogFile {
    let jokes: [Joke]
    /// The newest `updated_at` in the file: what to ask Firestore for changes after
    let cursor: FirestoreService.CatalogCursor?

    enum Problem: Error {
        case badResponse(Int)
        case unknownVersion(Int)
        case stale(Date)
        case tooSmall(Int)
    }

    /// A file older than this means the function that builds it has stopped
    static let maximumAge: TimeInterval = 8 * 24 * 60 * 60

    /// Downloads and reads the file, off the main actor.
    /// - Parameter minimumCount: Fewer jokes than this and the file is not trusted
    static func download(from url: URL, expectingAtLeast minimumCount: Int, now: Date = Date()) async throws -> JokeCatalogFile {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        // URLSession undoes the gzip transfer encoding itself
        let (data, response) = try await URLSession.shared.data(for: request)
        if let status = (response as? HTTPURLResponse)?.statusCode, status != 200 {
            throw Problem.badResponse(status)
        }
        return try read(data, expectingAtLeast: minimumCount, now: now)
    }

    static func read(_ data: Data, expectingAtLeast minimumCount: Int, now: Date = Date()) throws -> JokeCatalogFile {
        let contents = try JSONDecoder().decode(Contents.self, from: data)
        guard contents.version == 1 else { throw Problem.unknownVersion(contents.version) }

        let generatedAt = Date(timeIntervalSince1970: contents.generatedAt)
        guard now.timeIntervalSince(generatedAt) < maximumAge else { throw Problem.stale(generatedAt) }
        guard !contents.jokes.isEmpty, contents.jokes.count >= minimumCount else {
            throw Problem.tooSmall(contents.jokes.count)
        }
        return JokeCatalogFile(jokes: contents.jokes.map { $0.toJoke() }, cursor: contents.cursor)
    }

    private struct Contents: Decodable {
        let version: Int
        let generatedAt: TimeInterval
        let cursor: FirestoreService.CatalogCursor?
        let jokes: [Entry]

        enum CodingKeys: String, CodingKey {
            case version, cursor, jokes
            case generatedAt = "generated_at"
        }
    }

    private struct Entry: Decodable {
        let id: String
        let text: String
        let type: String
        let character: String?
        let tags: [String]?
        let sfw: Bool?
        let source: String?
        /// Seconds since 1970
        let createdAt: TimeInterval?
        let ratingCount: Int?
        let ratingAvg: Double?
        let likes: Int?
        let dislikes: Int?
        let shares: Int?
        let popularityScore: Double?

        enum CodingKeys: String, CodingKey {
            case id, text, type, character, tags, sfw, source, likes, dislikes, shares
            case createdAt = "created_at"
            case ratingCount = "rating_count"
            case ratingAvg = "rating_avg"
            case popularityScore = "popularity_score"
        }

        func toJoke() -> Joke {
            Joke(
                firestoreId: id,
                text: text,
                type: type,
                character: character,
                tags: tags,
                sfw: sfw,
                source: source,
                createdAt: createdAt.map(Date.init(timeIntervalSince1970:)),
                ratingCount: ratingCount,
                ratingAvg: ratingAvg,
                likes: likes,
                dislikes: dislikes,
                shares: shares,
                popularityScore: popularityScore
            )
        }
    }
}
