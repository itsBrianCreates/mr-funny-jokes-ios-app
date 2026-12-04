import Foundation
import FirebaseAnalytics

/// Service for logging analytics events to Firebase Analytics.
/// Wraps Analytics.logEvent() with app-specific event methods.
/// Phase 20 will wire these methods into ViewModels.
final class AnalyticsService {
    static let shared = AnalyticsService()

    private init() {}

    // MARK: - Rating Events

    /// Log when a user rates a joke as Hilarious or Horrible
    func logJokeRated(jokeId: String, character: String, rating: String) {
        Analytics.logEvent("joke_rated", parameters: [
            "joke_id": jokeId,
            "character": character,
            "rating": rating
        ])
    }

    // MARK: - Share Events

    /// Log when a user copies or shares a joke
    func logJokeShared(jokeId: String, method: String) {
        Analytics.logEvent("joke_shared", parameters: [
            "joke_id": jokeId,
            "method": method
        ])
    }

    /// Log when Laugh is turned on. Surface is "home_card" or "full_screen".
    func logJokeLaughed(jokeId: String, character: String, surface: String) {
        Analytics.logEvent("joke_laughed", parameters: [
            "joke_id": jokeId,
            "character": character,
            "surface": surface
        ])
    }

    /// Log when a joke is newly voted Not funny (the Horrible rating). Taking the vote
    /// back logs nothing. Surface is "home_card", "full_screen" or "feed_card".
    func logJokeNotFunny(jokeId: String, character: String, surface: String) {
        Analytics.logEvent("joke_not_funny", parameters: [
            "joke_id": jokeId,
            "character": character,
            "surface": surface
        ])
    }

    /// Log when a share sheet is opened for a joke's card image and link.
    /// Surface is "home_card", "full_screen", "more_menu", "style_picker" or "joke_sheet".
    func logShareStarted(jokeId: String, surface: String) {
        Analytics.logEvent("share_started", parameters: [
            "joke_id": jokeId,
            "surface": surface
        ])
    }

    /// Log when a share sheet finishes with a share.
    /// Destination is the share sheet's activity type (e.g. "com.apple.UIKit.activity.Message").
    func logShareCompleted(jokeId: String, style: String, format: String, destination: String) {
        Analytics.logEvent("share_completed", parameters: [
            "joke_id": jokeId,
            "style": style,
            "format": format,
            "destination": destination
        ])
    }

    /// Log when the app is opened from a shared joke link (mrfunnyjokes.app/j/<id>)
    func logShareLinkOpened(jokeId: String) {
        Analytics.logEvent("share_link_opened", parameters: [
            "joke_id": jokeId
        ])
    }

    // MARK: - Navigation Events

    /// Log when a user selects a character from the home screen
    func logCharacterSelected(characterId: String) {
        Analytics.logEvent("character_selected", parameters: [
            "character_id": characterId
        ])
    }

    /// Log when a user opens a topic, and from where ("search", "home" or "deep_link")
    func logTopicSelected(topicId: String, source: String) {
        Analytics.logEvent("topic_selected", parameters: [
            "topic_id": topicId,
            "source": source
        ])
    }

    // MARK: - Review Events

    /// Log when we ask iOS to show the App Store rating prompt.
    /// iOS decides whether it actually appears, so this counts asks, not prompts seen.
    func logReviewPrompted(appVersion: String, positiveRatings: Int) {
        Analytics.logEvent("review_prompted", parameters: [
            "app_version": appVersion,
            "positive_ratings": positiveRatings
        ])
    }

    // MARK: - Newsletter Events

    /// Log when the weekly email's sign-up sheet opens. Surface is "home_card" or "settings".
    func logNewsletterSignupOpened(surface: String) {
        Analytics.logEvent("newsletter_signup_opened", parameters: [
            "surface": surface
        ])
    }

    /// Log when a sign-up is sent (the confirmation email is on its way).
    /// The address itself is never logged.
    func logNewsletterSignupSent(surface: String) {
        Analytics.logEvent("newsletter_signup_sent", parameters: [
            "surface": surface
        ])
    }
}
