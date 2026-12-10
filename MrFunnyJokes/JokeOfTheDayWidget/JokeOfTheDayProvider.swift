import WidgetKit
import SwiftUI

struct JokeOfTheDayEntry: TimelineEntry {
    let date: Date
    let joke: SharedJokeOfTheDay
}

struct JokeOfTheDayProvider: TimelineProvider {

    /// How soon to try again when today's joke couldn't be fetched
    private static let retryInterval: TimeInterval = 30 * 60

    /// How many days after today get their own timeline entry
    private static let daysAhead = 2

    func placeholder(in context: Context) -> JokeOfTheDayEntry {
        JokeOfTheDayEntry(date: Date(), joke: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping (JokeOfTheDayEntry) -> Void) {
        let joke = SharedStorageService.shared.loadJokeOfTheDay() ?? .placeholder
        let entry = JokeOfTheDayEntry(date: Date(), joke: joke)
        completion(entry)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<JokeOfTheDayEntry>) -> Void) {
        Task {
            let now = Date()
            let midnight = JokeDay.nextMidnight(after: now)

            guard let today = await todaysJoke() else {
                // Today's joke couldn't be read. Show a stand-in and try again soon,
                // not at midnight, or the widget is wrong for the rest of the day.
                let standIn = SharedStorageService.shared.getRandomFallbackJoke() ?? .placeholder
                let retry = min(now.addingTimeInterval(Self.retryInterval), midnight)
                completion(Timeline(
                    entries: [JokeOfTheDayEntry(date: now, joke: standIn)],
                    policy: .after(retry)
                ))
                return
            }

            // The next days' jokes are already picked (`pickDailyJoke` keeps a week
            // filled), so each gets an entry that starts at its midnight. The widget
            // then changes on time even when iOS runs the midnight reload late.
            var entries = [JokeOfTheDayEntry(date: now, joke: today)]
            var day = midnight
            for _ in 0..<Self.daysAhead {
                guard let joke = await WidgetDataFetcher.fetchJokeOfTheDay(for: day) else { break }
                entries.append(JokeOfTheDayEntry(date: day, joke: joke))
                day = JokeDay.nextMidnight(after: day)
            }

            // Still reload at midnight: it saves the new day's joke for the app,
            // picks up a joke changed by hand, and adds the days after.
            completion(Timeline(entries: entries, policy: .after(midnight)))
        }
    }

    // MARK: - Private Helpers

    /// Today's joke: the saved one if it was saved today (Eastern Time), otherwise
    /// fetched and saved. Nil when it is out of date and the fetch fails.
    ///
    /// "Saved today" is by calendar day, not by age. A joke saved yesterday afternoon
    /// is under 24 hours old at midnight, and treating that as fresh kept yesterday's
    /// joke on the widget for the whole next day.
    private func todaysJoke() async -> SharedJokeOfTheDay? {
        let sharedStorage = SharedStorageService.shared

        if let saved = sharedStorage.loadJokeOfTheDay(), JokeDay.isToday(saved.lastUpdated) {
            return saved
        }

        guard let fetched = await WidgetDataFetcher.fetchJokeOfTheDay() else { return nil }
        sharedStorage.saveJokeOfTheDay(fetched)
        return fetched
    }
}
