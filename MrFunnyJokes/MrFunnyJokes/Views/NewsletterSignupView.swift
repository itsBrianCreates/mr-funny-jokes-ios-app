import SwiftUI

/// Sign-up for The Sunday Funnies, the weekly email: a full-height sheet that opens
/// with the keyboard up, one field and one button. Opened from the Home card and
/// from Settings.
struct NewsletterSignupView: View {
    /// Where the sheet was opened from, for analytics: "home_card" or "settings"
    let surface: String

    @Environment(\.dismiss) private var dismiss
    @AppStorage(NewsletterService.signedUpKey) private var signedUp = false

    @State private var email = ""
    @State private var isSending = false
    @State private var errorMessage: String?
    /// The address the confirmation email went to. Set once the sign-up is sent.
    @State private var sentTo: String?
    @FocusState private var emailFocused: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    if let sentTo {
                        sent(sentTo)
                    } else {
                        form
                    }
                }
                .padding(.horizontal, 24)
                .padding(.top, 8)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(sentTo == nil ? "Cancel" : "Done") {
                        dismiss()
                    }
                    .fontWeight(sentTo == nil ? .regular : .semibold)
                }
            }
        }
        // Always full height, on a plain background: at half height the keyboard
        // covered the button, and the see-through sheet made the text hard to read
        .presentationDetents([.large])
        .presentationBackground(Color(.systemBackground))
        .onAppear {
            AnalyticsService.shared.logNewsletterSignupOpened(surface: surface)
        }
        .task {
            // They tapped to sign up: open with the keyboard up, ready to type.
            // After the sheet has risen, or the focus is dropped.
            try? await Task.sleep(for: .milliseconds(450))
            if sentTo == nil { emailFocused = true }
        }
    }

    // MARK: - Form

    /// One thing to read, one field, one button
    private var form: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 10) {
                NewsletterFacesView(size: 40)

                Text("The Sunday Funnies")
                    .font(.largeTitle.weight(.bold))

                Text("Our weekly joke email. Free, every Sunday.")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 8) {
                TextField("Your email address", text: $email)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.send)
                    .focused($emailFocused)
                    .onSubmit(send)
                    .font(.body)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 52)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
                    .overlay {
                        RoundedRectangle(cornerRadius: 12)
                            .strokeBorder(errorMessage == nil ? Color(.separator) : .red, lineWidth: 1)
                    }
                    .accessibilityLabel("Email address")

                if let errorMessage {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            Button(action: send) {
                ZStack {
                    Text("Sign up")
                        .font(.headline)
                        .opacity(isSending ? 0 : 1)
                    if isSending {
                        ProgressView()
                            .tint(NewsletterStyle.buttonText)
                    }
                }
                // Not ready yet: a plain grey button, the system's own disabled look.
                // A faded yellow turned muddy in dark mode and read as an error.
                .foregroundStyle(canSend ? NewsletterStyle.buttonText : NewsletterStyle.disabledText)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(canSend ? NewsletterStyle.button : NewsletterStyle.disabledButton,
                            in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .disabled(isSending || !canSend)
            .animation(.easeOut(duration: 0.15), value: canSend)

            Text("One email a week. Unsubscribe anytime. [Privacy](https://mrfunnyjokes.app/privacy)")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private var canSend: Bool {
        NewsletterService.isValidEmail(email.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    // MARK: - Sent

    private func sent(_ address: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: "envelope.badge.fill")
                .font(.system(size: 44))
                .foregroundStyle(.accessibleYellow)
                .accessibilityHidden(true)
                .padding(.bottom, 6)

            Text("Check your email")
                .font(.largeTitle.weight(.bold))

            Text("We sent a link to \(address). Tap it to finish signing up.")
                .font(.body)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)

            Text("Not there? Look in your spam folder.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.top, 10)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 24)
    }

    // MARK: - Actions

    private func send() {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !isSending, NewsletterService.isValidEmail(address) else { return }
        HapticManager.shared.mediumImpact()
        isSending = true
        errorMessage = nil

        Task {
            do {
                try await NewsletterService.shared.subscribe(email: address, source: surface)
                AnalyticsService.shared.logNewsletterSignupSent(surface: surface)
                HapticManager.shared.success()
                emailFocused = false
                signedUp = true
                withAnimation {
                    sentTo = address
                }
            } catch {
                errorMessage = error.localizedDescription
            }
            isSending = false
        }
    }
}

/// The yellow button shared by the Home card and the sign-up form: the same in
/// light and dark
enum NewsletterStyle {
    static let button = Color(red: 0.99, green: 0.79, blue: 0)
    static let buttonText = Color(red: 0.16, green: 0.12, blue: 0)
    /// A button that can't be pressed yet: neutral grey in light and dark, never a
    /// faded version of its color
    static let disabledButton = Color(.tertiarySystemFill)
    static let disabledText = Color(.secondaryLabel)
}

/// The five tellers' pictures in an overlapped row
struct NewsletterFacesView: View {
    let size: CGFloat

    private let order: [JokeCharacter] = [.mrFunny, .mrPotty, .mrLove, .mrSad, .mrBad]

    var body: some View {
        HStack(spacing: -size * 0.25) {
            ForEach(order) { character in
                Image(character.imageName)
                    .resizable()
                    .scaledToFill()
                    .frame(width: size, height: size)
                    .clipShape(Circle())
                    .overlay(Circle().strokeBorder(Color(.systemBackground), lineWidth: 2))
            }
        }
        .accessibilityHidden(true)
    }
}

/// Home card that offers the weekly email. Shown in the promo slot until it is
/// closed or the sign-up is sent.
struct NewsletterPromoCardView: View {
    /// The button was tapped: open the sign-up sheet
    var onSignUp: () -> Void
    /// The X was tapped
    var onDismiss: () -> Void

    @State private var isAppearing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                NewsletterFacesView(size: 32)

                // Says what it is first (an email, weekly); the name comes second
                Text("Get our weekly joke email")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.primary)

                Text("The Sunday Funnies: a few jokes from each of us, every Sunday. Free.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Button {
                HapticManager.shared.lightTap()
                onSignUp()
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "envelope.fill")
                        .font(.body.weight(.medium))
                    Text("Sign up")
                        .font(.subheadline.weight(.semibold))
                }
                .foregroundStyle(NewsletterStyle.buttonText)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(NewsletterStyle.button, in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
        .overlay(alignment: .topTrailing) {
            Button {
                HapticManager.shared.lightTap()
                onDismiss()
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.title3)
                    .foregroundStyle(.secondary)
                    .padding(8)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
        .scaleEffect(isAppearing ? 1 : 0.95)
        .opacity(isAppearing ? 1 : 0)
        .onAppear {
            withAnimation(.spring(response: 0.5, dampingFraction: 0.8)) {
                isAppearing = true
            }
        }
    }
}

#Preview("Sheet") {
    NewsletterSignupView(surface: "settings")
}

#Preview("Card") {
    NewsletterPromoCardView(onSignUp: {}, onDismiss: {})
        .padding()
}
