import SwiftUI

/// Sign-up sheet for The Sunday Funnies, the weekly email. Opened from the Home
/// card and from Settings.
struct NewsletterSignupView: View {
    /// Where the sheet was opened from, for analytics: "home_card" or "settings"
    let surface: String

    @Environment(\.dismiss) private var dismiss
    @Environment(\.isWideLayout) private var isWideLayout
    @AppStorage(NewsletterService.signedUpKey) private var signedUp = false

    @State private var email = ""
    @State private var isSending = false
    @State private var errorMessage: String?
    /// The address the confirmation email went to. Set once the sign-up is sent.
    @State private var sentTo: String?
    @FocusState private var emailFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                if let sentTo {
                    sentSection(sentTo)
                } else {
                    introSection
                    emailSection
                }
            }
            .navigationTitle("The Sunday Funnies")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(sentTo == nil ? "Cancel" : "Done") {
                        dismiss()
                    }
                    .fontWeight(sentTo == nil ? .regular : .semibold)
                }
            }
        }
        // Wide windows are short: a medium sheet would hide the button behind the keyboard
        .presentationDetents(isWideLayout ? [.large] : [.medium, .large])
        .onAppear {
            AnalyticsService.shared.logNewsletterSignupOpened(surface: surface)
        }
    }

    // MARK: - Sections

    private var introSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 12) {
                NewsletterFacesView(size: 36)

                Text("A few jokes from each of us, in your inbox every Sunday.")
                    .font(.title3.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)

                Text("Free. One email a week. Reply with your own joke and it might make the next one.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 4)
        }
    }

    private var emailSection: some View {
        Section {
            TextField("Email address", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.send)
                .focused($emailFocused)
                .onSubmit(send)

            Button(action: send) {
                HStack {
                    Text("Send me jokes")
                        .fontWeight(.semibold)
                    Spacer()
                    if isSending {
                        ProgressView()
                    }
                }
            }
            .disabled(isSending || !NewsletterService.isValidEmail(email))
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if let errorMessage {
                    Text(errorMessage)
                        .foregroundStyle(.red)
                }
                Text("We use your email only to send The Sunday Funnies. Unsubscribe with one tap in any issue. [Privacy](https://mrfunnyjokes.app/privacy)")
            }
        }
    }

    private func sentSection(_ address: String) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "envelope.badge.fill")
                    .font(.largeTitle)
                    .foregroundStyle(.accessibleYellow)
                    .accessibilityHidden(true)

                Text("Check your inbox")
                    .font(.title3.weight(.semibold))

                Text("We sent an email to \(address). Tap the button in it and the jokes start on Sunday.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 4)
        } footer: {
            Text("Nothing there? Look in your spam folder.")
        }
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

                Text("Get The Sunday Funnies")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.primary)

                Text("A few jokes from each of us, in your inbox every Sunday. Free.")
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
                    Text("Send me jokes")
                        .font(.subheadline.weight(.semibold))
                }
                .foregroundStyle(Color(red: 0.16, green: 0.12, blue: 0))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(Color(red: 0.99, green: 0.79, blue: 0), in: RoundedRectangle(cornerRadius: 10))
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
