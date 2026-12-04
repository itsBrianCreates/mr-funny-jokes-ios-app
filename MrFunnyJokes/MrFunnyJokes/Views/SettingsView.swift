import SwiftUI
import AppIntents

struct SettingsView: View {
    @ObservedObject var notificationManager = NotificationManager.shared
    @Environment(\.dismiss) private var dismiss
    @AppStorage(NewsletterService.signedUpKey) private var newsletterSignedUp = false
    @State private var showingNewsletterSignup = false

    var body: some View {
        NavigationStack {
            List {
                notificationSection
                if NewsletterService.isAvailable {
                    newsletterSection
                }
                siriSection
                aboutSection
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .sheet(isPresented: $showingNewsletterSignup) {
                NewsletterSignupView(surface: "settings")
            }
        }
    }

    // MARK: - Newsletter Section

    private var newsletterSection: some View {
        Section {
            Button {
                HapticManager.shared.lightTap()
                showingNewsletterSignup = true
            } label: {
                HStack {
                    Label {
                        Text("The Sunday Funnies")
                    } icon: {
                        Image(systemName: "envelope.fill")
                            .foregroundStyle(.accessibleYellow)
                    }
                    Spacer()
                    if newsletterSignedUp {
                        Text("Signed up")
                            .foregroundStyle(.secondary)
                    }
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
            }
            .foregroundStyle(.primary)
        } header: {
            Text("Weekly Email")
        } footer: {
            Text(newsletterSignedUp
                 ? "Tap the button in the email we sent to confirm. To stop, use the unsubscribe link in any issue."
                 : "A few jokes from each character, in your inbox every Sunday. Free.")
        }
    }

    // MARK: - Notification Section

    private var notificationSection: some View {
        Section {
            // Main toggle
            Toggle(isOn: $notificationManager.notificationsEnabled) {
                Label {
                    Text("Daily Joke Reminder")
                } icon: {
                    Image(systemName: "bell.fill")
                        .foregroundStyle(.accessibleYellow)
                }
            }
            .onChange(of: notificationManager.notificationsEnabled) { _, newValue in
                if newValue && !notificationManager.isAuthorized {
                    requestPermission()
                }
            }

            // Manage Notifications button (only show when enabled)
            if notificationManager.notificationsEnabled {
                Button {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                } label: {
                    HStack {
                        Label {
                            Text("Manage Notifications")
                        } icon: {
                            Image(systemName: "gear")
                                .foregroundStyle(.blue)
                        }
                        Spacer()
                        Image(systemName: "arrow.up.right")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                    }
                }
                .foregroundStyle(.primary)
            }

            // Permission status warning
            if notificationManager.notificationsEnabled && !notificationManager.isAuthorized {
                HStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)

                    VStack(alignment: .leading, spacing: 2) {
                        Text("Notifications Disabled")
                            .font(.subheadline.weight(.medium))
                        Text("Enable in Settings to receive daily jokes")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    Button("Open Settings") {
                        openSystemSettings()
                    }
                    .font(.caption.weight(.medium))
                    .buttonStyle(.bordered)
                }
                .padding(.vertical, 4)
            }
        } header: {
            Text("Notifications")
        } footer: {
            Text("Want to adjust when you get jokes? Tap above to manage your notification preferences in Settings.")
        }
    }

    // MARK: - Siri Section

    private var siriSection: some View {
        Section {
            SiriTipView(intent: TellJokeIntent())
                .siriTipViewStyle(.automatic)
        } header: {
            Text("Siri")
        } footer: {
            Text("Say this to get a random joke without opening the app.")
        }
    }

    // MARK: - About Section

    private var aboutSection: some View {
        Section {
            HStack {
                Text("Version")
                Spacer()
                Text(appVersion)
                    .foregroundStyle(.secondary)
            }

            HStack {
                Text("Build")
                Spacer()
                Text(buildNumber)
                    .foregroundStyle(.secondary)
            }
        } header: {
            Text("About")
        }
    }

    // MARK: - Helpers

    private func requestPermission() {
        Task {
            let granted = await notificationManager.requestAuthorization()
            if !granted {
                await MainActor.run {
                    notificationManager.notificationsEnabled = false
                }
            }
        }
    }

    private func openSystemSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }

    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
    }

    private var buildNumber: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }
}

#Preview {
    SettingsView()
}
