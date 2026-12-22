import SwiftUI
import FirebaseCore
import UserNotifications

@main
struct MrFunnyJokesApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    init() {
        FirebaseApp.configure()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

// MARK: - App Delegate

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Set up notification delegate
        UNUserNotificationCenter.current().delegate = NotificationManager.shared

        // Check current authorization status
        NotificationManager.shared.checkAuthorizationStatus()

        // Re-schedule notifications if enabled (in case app was updated)
        if NotificationManager.shared.notificationsEnabled {
            NotificationManager.shared.scheduleJokeOfTheDayNotification()
        }

        return true
    }
}

// MARK: - Root View

/// Manages the transition from splash screen to main content
/// Coordinates background loading during splash for a snappier experience
struct RootView: View {
    private enum SplashPhase {
        case showing
        /// Home is fading in and the faces are on their way to it
        case leaving
        case gone
    }

    /// ViewModel is created lazily AFTER splash screen renders to avoid blocking the main thread
    @State private var jokeViewModel: JokeViewModel?
    @State private var splash: SplashPhase = .showing
    /// Home has been built, so nothing is left to hold up the splash's animation
    @State private var homeIsBuilt = false
    @State private var splashMinimumTimePassed = false
    @State private var handoff = SplashHandoff()

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Minimum time to show splash (reduced for faster perceived startup)
    private let minimumSplashDuration: Double = 1.0

    /// How much of that the faces get at least: time to bounce in. It only makes the
    /// splash longer when building Home took more than the rest.
    private let minimumFacesDuration: Double = 0.55

    @State private var launchedAt = Date.now

    /// Maximum time to show splash before forcing transition (prevents infinite freeze).
    /// A safety net only: `JokeViewModel` stops waiting on the network 1.5s after launch.
    private let maximumSplashDuration: Double = 3.0

    var body: some View {
        ZStack {
            // Main content - only created after viewModel is initialized
            if let jokeViewModel = jokeViewModel {
                SplashTransitionView(
                    jokeViewModel: jokeViewModel,
                    splashMinimumTimePassed: splashMinimumTimePassed,
                    onReady: leaveSplash
                )
                .onAppear {
                    // Building the view model and Home holds the main thread for a
                    // moment. The faces wait for that under the still title, and
                    // start on a later pass, or their entrance is lost to it.
                    DispatchQueue.main.async {
                        homeIsBuilt = true
                        startSplashTimer()
                    }
                }
                .environment(handoff)
                // Scoped to the fade: an animation on everything inside would reach
                // the feed's scroll view
                .animation(.easeInOut(duration: 0.35).delay(0.05)) { $0.opacity(splash == .showing ? 0 : 1) }
            }

            // Splash screen overlay
            if splash != .gone {
                SplashScreenView(handoff: handoff, isAnimating: homeIsBuilt, isLeaving: splash == .leaving)
                    .zIndex(1)
            }
        }
        .onAppear {
            launchedAt = .now
            startMaximumSplashTimer()
            #if DEBUG
            ShareCardDebugRenderer.renderIfRequested()
            #endif
            // Pre-warm haptic engines on a background thread
            Task.detached { HapticManager.shared.warmUp() }
            // Defer ViewModel creation so the animated splash renders first.
            // JokeViewModel() triggers FirestoreService.shared init which is heavy
            // on first launch — this keeps it off the initial render path.
            DispatchQueue.main.async {
                let viewModel = JokeViewModel()
                jokeViewModel = viewModel
                #if DEBUG
                CatalogBenchmark.runIfRequested(with: viewModel)
                #endif
            }
        }
    }

    private func startSplashTimer() {
        let left = minimumSplashDuration - Date.now.timeIntervalSince(launchedAt)
        DispatchQueue.main.asyncAfter(deadline: .now() + max(left, minimumFacesDuration)) {
            splashMinimumTimePassed = true
        }
    }

    private func startMaximumSplashTimer() {
        // Fallback: Force transition after maximum duration to prevent infinite freeze
        DispatchQueue.main.asyncAfter(deadline: .now() + maximumSplashDuration) {
            leaveSplash()
        }
    }

    /// The title fades, the faces fly to their places on Home, and Home fades in
    /// around them. With Reduce Motion, or no character row to land in, the splash
    /// fades out and Home fades in.
    private func leaveSplash() {
        guard splash == .showing else { return }
        if reduceMotion || !handoff.canLand {
            handoff.release()
        }
        splash = .leaving
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(SplashHandoff.flightDuration))
            // In one step, with no animation: Home's faces are where the splash's are
            splash = .gone
            handoff.release()
        }
    }
}

/// Helper view that properly observes the viewModel using @ObservedObject
/// This ensures SwiftUI receives updates when isInitialLoading changes
private struct SplashTransitionView: View {
    @ObservedObject var jokeViewModel: JokeViewModel
    let splashMinimumTimePassed: Bool
    /// Home can be shown
    let onReady: () -> Void

    var body: some View {
        MainContentView(jokeViewModel: jokeViewModel)
            .onChange(of: jokeViewModel.isInitialLoading) { _, isLoading in
                checkTransitionConditions()
            }
            .onChange(of: splashMinimumTimePassed) { _, _ in
                checkTransitionConditions()
            }
            .onAppear {
                // Check immediately in case loading already finished
                checkTransitionConditions()
            }
    }

    private func checkTransitionConditions() {
        // Transition when both conditions are met:
        // 1. The splash, and the faces on it, have had their minimum time
        // 2. Initial loading is complete
        guard splashMinimumTimePassed, !jokeViewModel.isInitialLoading else { return }
        onReady()
    }
}

// MARK: - Main Content View

/// The main app content with tab navigation
/// Separated from ContentView to allow viewModel injection from RootView
struct MainContentView: View {
    @ObservedObject var jokeViewModel: JokeViewModel
    @State private var selectedTab: AppTab = .home
    @State private var navigationPath = NavigationPath()
    @State private var meNavigationPath = NavigationPath()
    @State private var searchNavigationPath = NavigationPath()
    @State private var showingSettings = false
    @State private var scrollToJokeOfTheDay = false
    /// True once the Home feed has left the top; its title is only shown there
    @State private var homeIsScrolled = false
    /// The joke shown full screen: the Joke of the Day (card, widget, notification)
    /// or a joke opened from a shared link
    @State private var fullScreenJoke: FullScreenJoke?
    @State private var windowWidth: CGFloat = 0

    @Environment(\.colorScheme) private var colorScheme
    @Environment(SplashHandoff.self) private var splashHandoff: SplashHandoff?

    enum AppTab: Hashable {
        case home
        case me
        case search
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            Tab("Home", systemImage: "house.fill", value: .home) {
                homeTab
            }

            Tab("Me", systemImage: "person.fill", value: .me) {
                meTab
            }

            Tab(value: .search, role: .search) {
                searchTab
            }
        }
        .tint(.accessibleYellow)
        .onChange(of: selectedTab) { _, tab in
            // A link that opens another tab: the splash has no row to fly its faces to
            splashHandoff?.homeIsShowing = tab == .home
        }
        .reviewPrompt()
        .onOpenURL { url in
            handleDeepLink(url)
        }
        .onAppear {
            // Clear navigation state on app launch to prevent returning to
            // a frozen screen after force-close. SwiftUI's state restoration
            // can preserve navigationPath, so we reset it to ensure users
            // always start at the home screen.
            navigationPath = NavigationPath()
        }
        .onReceive(NotificationCenter.default.publisher(for: .didTapJokeOfTheDayNotification)) { _ in
            // The daily notification opens today's joke full screen, over Home
            selectedTab = .home
            navigationPath = NavigationPath()
            scrollToJokeOfTheDay = true
            presentJokeOfTheDay()
        }
        .sheet(isPresented: $showingSettings) {
            SettingsView()
        }
        .fullScreenCover(item: $fullScreenJoke) { presented in
            JokeFullScreenView(
                viewModel: jokeViewModel,
                openedJoke: presented.joke,
                isJokeOfTheDay: presented.isJokeOfTheDay,
                list: presented.list,
                openedFrom: presented.openedFrom,
                zoomSpace: presented.zoomSpace,
                isDark: colorScheme == .dark
            )
        }
        .environment(\.openFullScreenJoke, OpenFullScreenJokeAction { fullScreenJoke = $0 })
        // A chip or the teller's picture on the full screen joke closes it and opens
        // that page in the tab the person is in. Each tab's stack replaces this with
        // its own.
        .environment(\.openJokes, OpenJokesAction { openFromFullScreen($0) })
        .environment(\.topicJokeCounts, topicJokeCounts)
        // Outermost so every tab, pushed screen and sheet sees it
        .environment(\.isWideLayout, windowWidth >= AdaptiveLayout.wideMinWidth)
        .onGeometryChange(for: CGFloat.self) { geometry in
            geometry.size.width
        } action: { width in
            windowWidth = width
        }
    }

    /// Two steps, or the joke closing and the page sliding in cross each other: the
    /// page goes in at once, unseen under the joke, then the joke shrinks away and
    /// there it is.
    private func openFromFullScreen(_ destination: JokeDestination) {
        // Its card is under the new page now, so there is nothing to shrink into
        fullScreenJoke?.zoomSpace = nil
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            switch selectedTab {
            case .home: navigationPath.append(destination)
            case .me: meNavigationPath.append(destination)
            case .search: searchNavigationPath.append(destination)
            }
        }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(50))
            fullScreenJoke = nil
        }
    }

    // MARK: - Topics

    /// Joke counts for the topics that have a page, for "More like this" chips
    private var topicJokeCounts: [String: Int] {
        jokeViewModel.topicJokeCounts
    }

    // MARK: - Deep Linking

    private func handleDeepLink(_ url: URL) {
        // Universal Link from a shared joke: https://mrfunnyjokes.app/j/<jokeId>
        if url.scheme == "https" || url.scheme == "http" {
            let parts = url.pathComponents.filter { $0 != "/" }
            if url.host?.hasSuffix("mrfunnyjokes.app") == true, parts.count == 2, parts[0] == "j" {
                openSharedJoke(id: parts[1])
            } else {
                selectedTab = .home
            }
            return
        }

        guard url.scheme == "mrfunnyjokes" else { return }

        switch url.host {
        case "jotd":
            // Widget tap: Home, with today's joke full screen
            selectedTab = .home
            presentJokeOfTheDay()
        case "joke":
            // mrfunnyjokes://joke/<jokeId>: the same joke page a shared link opens
            if let id = url.pathComponents.dropFirst().first {
                openSharedJoke(id: id)
            } else {
                selectedTab = .home
            }
        case "home":
            selectedTab = .home
        case "me":
            selectedTab = .me
        case "search":
            selectedTab = .search
        case "topic":
            // mrfunnyjokes://topic/<topicId>: the topic's page on the Search tab,
            // as if it had been tapped in Browse. An unknown ID just opens Search.
            selectedTab = .search
            let topicId = url.pathComponents.dropFirst().first
            if let topic = JokeTopic.all.first(where: { $0.id == topicId }) {
                AnalyticsService.shared.logTopicSelected(topicId: topic.id, source: "deep_link")
                // Replaces the path, so opening links twice doesn't stack pages
                searchNavigationPath = NavigationPath([JokeDestination.topic(topic)])
            }
        default:
            selectedTab = .home
        }
    }

    /// Shows today's joke full screen. On a cold launch (widget, notification) the
    /// joke may still be loading, so this waits a moment for it.
    private func presentJokeOfTheDay() {
        Task { @MainActor in
            for _ in 0..<30 {
                if let joke = jokeViewModel.jokeOfTheDay, !jokeViewModel.isLoadingJokeOfTheDay {
                    fullScreenJoke = FullScreenJoke(joke: joke, isJokeOfTheDay: true)
                    return
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            if let joke = jokeViewModel.jokeOfTheDay {
                fullScreenJoke = FullScreenJoke(joke: joke, isJokeOfTheDay: true)
            }
        }
    }

    /// Opens the joke a shared link points at, full screen. An unknown ID opens Home.
    private func openSharedJoke(id: String) {
        selectedTab = .home
        AnalyticsService.shared.logShareLinkOpened(jokeId: id)
        Task { @MainActor in
            guard let joke = await jokeViewModel.jokeForLink(firestoreId: id) else { return }
            fullScreenJoke = FullScreenJoke(
                joke: joke,
                isJokeOfTheDay: joke.firestoreId == jokeViewModel.jokeOfTheDay?.firestoreId
            )
        }
    }

    // MARK: - Home Tab

    private var headerTitle: String {
        if let category = jokeViewModel.selectedCategory {
            return category.rawValue
        }
        return "All Jokes"
    }

    private var homeTab: some View {
        NavigationStack(path: $navigationPath) {
            JokeFeedView(
                viewModel: jokeViewModel,
                onCharacterTap: { character in
                    AnalyticsService.shared.logCharacterSelected(characterId: character.id)
                    navigationPath.append(character)
                },
                isScrolled: $homeIsScrolled
            )
            .jokeZoomSpace()
            // The title shows at the top of the feed and fades out on scroll,
            // leaving only the filter: over a scrolling feed it told the reader
            // nothing. Ours takes the system title's place in the bar (a principal
            // item does that), so it can fade; the system one stays for VoiceOver.
            .navigationTitle(headerTitle)
            .navigationBarTitleDisplayMode(.inline)
            // No bar behind the title: the feed fades softly under the status bar
            // and no line is drawn across it
            .softTopScrollEdge()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(headerTitle)
                        .font(.headline)
                        .opacity(homeIsScrolled ? 0 : 1)
                        .animation(.easeOut(duration: 0.2), value: homeIsScrolled)
                        .accessibilityHidden(true)
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    filterMenu
                }
            }
            .navigationDestination(for: JokeCharacter.self) { character in
                CharacterDetailView(character: character)
                    .jokeZoomSpace()
            }
            .jokeDestinations(viewModel: jokeViewModel)
        }
        .environment(\.openJokes, OpenJokesAction { navigationPath.append($0) })
    }

    private var filterMenu: some View {
        Menu {
            Button {
                jokeViewModel.selectCategory(nil)
            } label: {
                Label("All Jokes", systemImage: "sparkles")
            }

            Divider()

            ForEach(JokeCategory.allCases) { category in
                Button {
                    jokeViewModel.selectCategory(category)
                } label: {
                    Label(category.rawValue, systemImage: category.icon)
                }
            }
        } label: {
            if let category = jokeViewModel.selectedCategory, homeIsScrolled {
                // A filter is on and the title has scrolled away: say which here
                Label(category.rawValue, systemImage: "line.3.horizontal.decrease.circle.fill")
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
            } else {
                Image(systemName: "line.3.horizontal.decrease.circle")
                    .font(.title3)
                    .foregroundStyle(.primary)
            }
        }
        .accessibilityLabel("Filter jokes")
        .accessibilityValue(jokeViewModel.selectedCategory?.rawValue ?? "All Jokes")
    }

    // MARK: - Me Tab

    private var meTab: some View {
        NavigationStack(path: $meNavigationPath) {
            MeView(viewModel: jokeViewModel)
                .jokeZoomSpace()
                .navigationTitle("My Jokes")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            showingSettings = true
                        } label: {
                            Image(systemName: "gearshape.fill")
                                .font(.title3)
                                .foregroundStyle(.primary)
                        }
                    }
                }
                .jokeDestinations(viewModel: jokeViewModel)
        }
        .environment(\.openJokes, OpenJokesAction { meNavigationPath.append($0) })
    }

    // MARK: - Search Tab

    private var searchTab: some View {
        NavigationStack(path: $searchNavigationPath) {
            SearchView(viewModel: jokeViewModel)
                .jokeZoomSpace()
                .navigationTitle("Search")
                .navigationBarTitleDisplayMode(.inline)
                .jokeDestinations(viewModel: jokeViewModel)
        }
        .environment(\.openJokes, OpenJokesAction { searchNavigationPath.append($0) })
    }
}
