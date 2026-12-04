import Foundation

/// Signs an email address up for The Sunday Funnies, the weekly email.
///
/// The app only posts the address to `mrfunnyjokes.app/newsletter/subscribe`
/// (`functions/newsletter.js`). That sends a confirmation email, and the address is
/// subscribed once the link in it is tapped, so the app never knows whether someone
/// is really subscribed: `hasSignedUp` only means the form was sent from this device.
final class NewsletterService {
    static let shared = NewsletterService()

    /// The one switch for the weekly email. While false the app shows no way to sign
    /// up: no Home card and no Settings row. The form, the service and the backend
    /// (`functions/newsletter.js`) are all kept. Set to true once the functions are
    /// deployed and `mrfunnyjokes.app/newsletter` answers.
    static let isAvailable = false

    /// `UserDefaults` key: the sign-up form was sent from this device
    static let signedUpKey = "newsletterSignedUp"
    /// `UserDefaults` key: the Home card was closed
    static let promoDismissedKey = "newsletterPromoDismissed"

    enum SubscribeError: LocalizedError {
        case invalidEmail
        case tooManySignUps
        case failed

        var errorDescription: String? {
            switch self {
            case .invalidEmail: return "That doesn't look like an email address."
            case .tooManySignUps: return "Too many sign-ups today. Try again tomorrow."
            case .failed: return "That didn't go through. Check your connection and try again."
            }
        }
    }

    private let endpoint = URL(string: "https://mrfunnyjokes.app/newsletter/subscribe")!

    private init() {}

    /// A quick check before asking the server, which has the final say
    static func isValidEmail(_ email: String) -> Bool {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.count <= 254
            && trimmed.range(of: #"^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$"#, options: .regularExpression) != nil
    }

    /// Sends the confirmation email. `source` is where the form was opened from
    /// ("home_card" or "settings").
    func subscribe(email: String, source: String) async throws {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isValidEmail(trimmed) else { throw SubscribeError.invalidEmail }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["email": trimmed, "source": source])

        let response: URLResponse
        do {
            (_, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw SubscribeError.failed
        }
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: return
        case 400: throw SubscribeError.invalidEmail
        case 429: throw SubscribeError.tooManySignUps
        default: throw SubscribeError.failed
        }
    }
}
