import SwiftUI

struct JokeFeedView: View {
    @ObservedObject var viewModel: JokeViewModel
    @StateObject private var rankingsViewModel = AllTimeRankingsViewModel()
    let onCharacterTap: (JokeCharacter) -> Void
    /// Set true once the feed has scrolled off its top, for the title in the bar
    var isScrolled: Binding<Bool> = .constant(false)

    /// State for navigating to All-Time Top 10 detail view
    @State private var allTimeTopTenDestination: RankingType?

    @Environment(\.openJokes) private var openJokes
    @Environment(\.openFullScreenJoke) private var openFullScreenJoke

    /// Persistent state for YouTube promo dismissal
    @AppStorage("youtubePromoDismissed") private var youtubePromoDismissed = false

    /// The weekly email card: closed with its X, or the sign-up was sent
    @AppStorage(NewsletterService.promoDismissedKey) private var newsletterPromoDismissed = false
    @AppStorage(NewsletterService.signedUpKey) private var newsletterSignedUp = false
    @State private var showingNewsletterSignup = false

    /// Unique identifier for the top anchor - used for reliable scroll-to-top
    private let topAnchorID = "feed-top-anchor"

    /// Show character carousel only when viewing "All" jokes (no category filter)
    private var showCharacterCarousel: Bool {
        viewModel.selectedCategory == nil
    }

    /// Show Joke of the Day only when viewing "All" jokes (no category filter)
    private var showJokeOfTheDay: Bool {
        viewModel.selectedCategory == nil
    }

    /// Show the weekly email card only when viewing "All" jokes, until it is closed
    /// or the sign-up is sent
    private var showNewsletterPromo: Bool {
        NewsletterService.isAvailable
            && viewModel.selectedCategory == nil && !newsletterPromoDismissed && !newsletterSignedUp
    }

    /// Show YouTube promo card only when viewing "All" jokes and not dismissed.
    /// The two promos share one slot: the weekly email goes first.
    private var showYouTubePromo: Bool {
        viewModel.selectedCategory == nil && !youtubePromoDismissed && !showNewsletterPromo
    }

    /// Show All-Time Top 10 carousel only when viewing "All" jokes
    private var showAllTimeTopTen: Bool {
        viewModel.selectedCategory == nil
    }


    /// Nothing to show yet and jokes are on the way: placeholder cards stand in for the
    /// feed, and everything that depends on the jokes waits, so the feed appears in one step
    private var showsSkeleton: Bool {
        viewModel.isLoadingFirstFeed
    }

    /// Placeholder cards for the skeleton: (lines of text, width of the last line)
    private let skeletonCards: [(lineCount: Int, lastLineWidth: CGFloat)] = [
        (2, 0.6), (1, 0.85), (3, 0.5), (2, 0.7), (2, 0.4)
    ]

    /// Filtered jokes excluding the Joke of the Day to avoid duplicates
    private var feedJokes: [Joke] {
        guard showJokeOfTheDay, !viewModel.isLoadingJokeOfTheDay, let jotd = viewModel.jokeOfTheDay else {
            return viewModel.filteredJokes
        }
        return viewModel.filteredJokes(without: jotd)
    }

    /// Feed columns adapt to available width: one column on a closed iPhone,
    /// two or more on wide windows (iPhone Duo inner display, landscape Max, Mirroring).
    /// Width-based rather than size-class-based so it reflows during live resizing.
    private let feedColumns = [GridItem(.adaptive(minimum: 340), spacing: 16, alignment: .top)]

    /// The jokes on screen, so the reader's place can be kept when the column count
    /// changes (fold/unfold, rotation, window resize). Not a `.scrollPosition` binding:
    /// that pins the list to a joke and pins it again on every new layout, which threw
    /// a two-column feed back to the top whenever a joke was opened.
    @State private var onScreen = JokesOnScreen()

    /// True while the header is in view, so a width change leaves the user at the top
    /// instead of snapping to the first joke card.
    @State private var isNearTop = true

    /// True once the feed has scrolled far enough to fade the pinned characters out
    @State private var charactersAreCovered = false

    /// The first joke on screen after the reader's last scroll. Captured only when a scroll
    /// comes to rest: a resize changes what is on screen before the width-change handler runs.
    @State private var readingAnchorId: UUID?

    /// Scrolls back to `readingAnchorId` after a width change, until the layout has settled
    @State private var returnToPlace: Task<Void, Never>?

    var body: some View {
        ScrollViewReader { proxy in
            feedScrollView(proxy: proxy)
            .environment(\.jokePagingList, feedJokes)
            .navigationDestination(item: $allTimeTopTenDestination) { type in
                AllTimeTopTenDetailView(
                    viewModel: rankingsViewModel,
                    jokeViewModel: viewModel,
                    selectedType: type
                )
            }
        }
    }

    /// The scrolling feed: full-width header, joke grid, footer
    private func feedScrollView(proxy: ScrollViewProxy) -> some View {
        ScrollView {
            LazyVGrid(columns: feedColumns, spacing: 16) {
                Section {
                    if showsSkeleton {
                        ForEach(skeletonCards.indices, id: \.self) { index in
                            SkeletonCardView(
                                lineCount: skeletonCards[index].lineCount,
                                lastLineWidth: skeletonCards[index].lastLineWidth
                            )
                        }
                        .transition(.opacity)
                        .accessibilityHidden(true)
                    }

                    // Regular joke feed (empty while the skeleton shows)
                    ForEach(feedJokes) { joke in
                        JokeCardView(
                            joke: joke,
                            onCopy: { viewModel.copyJoke(joke) },
                            onRate: { rating in viewModel.rateJoke(joke, rating: rating) },
                            onSave: { viewModel.saveJoke(joke) },
                            onView: { viewModel.markJokeViewed(joke) },
                            counts: viewModel.counts(for: joke),
                            onLaugh: { isOn in viewModel.laugh(joke, isOn: isOn, surface: "feed_card") },
                            onNotFunny: { viewModel.toggleNotFunny(joke, surface: "feed_card") }
                        )
                        .onAppear {
                            // Track impression for feed freshness
                            viewModel.markJokeImpression(joke)
                        }
                    }
                } header: {
                    feedHeader
                } footer: {
                    feedFooter
                }
            }
            .scrollTargetLayout()
            .padding(.horizontal)
            .padding(.top, 8)
            .padding(.bottom, 16)
            .coordinateSpace(.named(PinnedBehindFeed.feedSpace))
            // Scrolling to the top goes to the whole feed, not to something in its header:
            // far down the feed the header is no longer built, and there is nothing to find
            .id(topAnchorID)
        }
        .scrollDisabled(showsSkeleton)
        .onScrollTargetVisibilityChange(idType: UUID.self, threshold: 0.5) { ids in
            onScreen.ids = Set(ids)
        }
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top < 200
        } action: { _, nearTop in
            isNearTop = nearTop
        }
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top > 70
        } action: { _, covered in
            charactersAreCovered = covered
        }
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top > 12
        } action: { _, scrolled in
            isScrolled.wrappedValue = scrolled
        }
        .onScrollPhaseChange { oldPhase, newPhase in
            // The reader has taken over
            if newPhase == .tracking || newPhase == .interacting { returnToPlace?.cancel() }
            // Only user-driven scrolls move the anchor; resizes and programmatic
            // scrolls settle through other phases and must not overwrite it.
            guard newPhase == .idle,
                  oldPhase == .interacting || oldPhase == .decelerating else { return }
            readingAnchorId = isNearTop ? nil : feedJokes.first { onScreen.ids.contains($0.id) }?.id
        }
        .onGeometryChange(for: CGFloat.self) { geometry in
            geometry.size.width
        } action: { _ in
            // The scroll view keeps its raw offset across a width change, which lands
            // on a different joke once the column count changes. Re-anchor explicitly.
            guard let anchorId = readingAnchorId else { return }
            proxy.scrollTo(anchorId, anchor: .top)
            // The rows above the joke are only estimated at first, so this can land a
            // few jokes off, more so far down the feed. Repeat while the new layout
            // measures them; once it is in place, scrolling there again does nothing.
            returnToPlace?.cancel()
            returnToPlace = Task { @MainActor in
                for wait in [50, 100, 150, 200] {
                    try? await Task.sleep(for: .milliseconds(wait))
                    guard !Task.isCancelled else { return }
                    proxy.scrollTo(anchorId, anchor: .top)
                }
            }
        }
        .refreshable {
            // Full reset per CONTEXT.md, and the Top 10 with it
            async let rankings: Void = rankingsViewModel.refresh()
            await viewModel.refresh()
            await rankings
            // Scroll to top after refresh - delay needed for SwiftUI refresh animation to complete
            try? await Task.sleep(for: .milliseconds(100))
            withAnimation(.easeOut(duration: 0.2)) {
                proxy.scrollTo(topAnchorID, anchor: .top)
            }
        }
        .onChange(of: viewModel.feedGeneration) { oldGeneration, _ in
            // The first feed of a launch arrives with the list still at the top; scrolling
            // to the anchor anyway nudges the whole page up by the grid's top padding
            guard oldGeneration > 0 else { return }
            // A fresh feed (back after a long break) starts from the top, where the unseen jokes are.
            readingAnchorId = nil
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(50))
                proxy.scrollTo(topAnchorID, anchor: .top)
            }
        }
        .onChange(of: viewModel.selectedCategory) {
            // Scroll to top when filter changes
            readingAnchorId = nil
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(50))
                withAnimation(.easeOut(duration: 0.25)) {
                    proxy.scrollTo(topAnchorID, anchor: .top)
                }
            }
        }
    }

    /// Full-width content above the joke grid
    private var feedHeader: some View {
        VStack(spacing: 16) {
            // Holds the gap above the first item
            Color.clear
                .frame(height: 0)

            // Offline indicator banner
            if viewModel.isOffline {
                OfflineBannerView()
                    .transition(.move(edge: .top).combined(with: .opacity))
            }

            // Character carousel (only when "All" is selected)
            if showCharacterCarousel {
                CharacterCarouselView(onCharacterTap: onCharacterTap)
                    .modifier(PinnedBehindFeed())
                    // Once faded they are still there behind the cards; a tap in
                    // the gap between two cards must not open a character
                    .allowsHitTesting(!charactersAreCovered)
                    .accessibilityHidden(charactersAreCovered)
            }

            // Joke of the Day hero section (only when "All" is selected)
            // A placeholder holds its place until today's joke is known
            if showJokeOfTheDay, showsSkeleton || viewModel.isLoadingJokeOfTheDay {
                SkeletonJokeOfTheDayView()
                    .transition(.opacity)
                    .accessibilityHidden(true)
            } else if showJokeOfTheDay, let jokeOfTheDay = viewModel.jokeOfTheDay {
                JokeOfTheDayView(
                    joke: jokeOfTheDay,
                    counts: viewModel.counts(for: jokeOfTheDay),
                    onOpen: { openFullScreenJoke?(jokeOfTheDay, isJokeOfTheDay: true) },
                    onLaugh: { isOn in viewModel.laugh(jokeOfTheDay, isOn: isOn, surface: "home_card") },
                    onShare: { viewModel.shareJoke(jokeOfTheDay, from: .homeCard) },
                    onCopy: { viewModel.copyJoke(jokeOfTheDay) },
                    onSave: { viewModel.saveJoke(jokeOfTheDay) },
                    onNotFunny: { viewModel.toggleNotFunny(jokeOfTheDay, surface: "home_card") }
                )
                .jokeZoomSource(jokeOfTheDay, cornerRadius: JokeOfTheDayView.cornerRadius)
                .onAppear {
                    viewModel.markJokeImpression(jokeOfTheDay)
                }
            }

            // Shortcut to the topic that's in season (only when "All" is selected)
            if viewModel.selectedCategory == nil, !viewModel.isStarterFeed,
               let seasonal = viewModel.inSeasonTopic {
                SeasonalTopicCardView(topic: seasonal.topic, count: seasonal.count) {
                    AnalyticsService.shared.logTopicSelected(topicId: seasonal.topic.id, source: "home")
                    openJokes?(.topic(seasonal.topic))
                }
            }

            // All-Time Top 10 carousel (only when "All" is selected)
            if showAllTimeTopTen, !showsSkeleton {
                AllTimeTopTenCarouselView(
                    viewModel: rankingsViewModel,
                    onCardTap: { type in
                        allTimeTopTenDestination = type
                    }
                )
            }

            // Weekly email card, in the promo slot until it is closed or used
            if showNewsletterPromo, !showsSkeleton {
                NewsletterPromoCardView(
                    onSignUp: { showingNewsletterSignup = true },
                    onDismiss: {
                        withAnimation(.easeInOut(duration: 0.3)) {
                            newsletterPromoDismissed = true
                        }
                    }
                )
                .transition(.asymmetric(
                    insertion: .opacity,
                    removal: .opacity.combined(with: .scale(scale: 0.95))
                ))
            }

            // YouTube promo card (only when "All" is selected and not dismissed)
            if showYouTubePromo, !showsSkeleton {
                YouTubePromoCardView(onDismiss: {
                    withAnimation(.easeInOut(duration: 0.3)) {
                        youtubePromoDismissed = true
                    }
                })
                .transition(.asymmetric(
                    insertion: .opacity,
                    removal: .opacity.combined(with: .scale(scale: 0.95))
                ))
            }
        }
        // The zero-height anchor still takes one row of spacing; take it back so the
        // characters sit right under the bar
        .padding(.top, -16)
        // On the header, not the card: the card goes away once the sign-up is sent,
        // and a sheet attached to it would close with it
        .sheet(isPresented: $showingNewsletterSignup) {
            NewsletterSignupView(surface: "home_card")
        }
    }

    /// Full-width content below the joke grid
    @ViewBuilder
    private var feedFooter: some View {
        if showsSkeleton {
            EmptyView()
        } else if viewModel.isDownloadingCatalog {
            // First launch: only the starter jokes are in the feed so far
            ProgressView("Loading more jokes…")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
        } else if !feedJokes.isEmpty {
            // The whole catalog is in the feed, so its end is the end
            EndOfFeedView()
        }
    }
}

// MARK: - Offline Banner View

struct OfflineBannerView: View {
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Text("You're offline")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Spacer()

            Text("Showing saved jokes")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
    }
}

// MARK: - Load More Button

struct LoadMoreButton: View {
    let action: () -> Void

    /// Primary yellow color matching app branding
    private let primaryYellow = Color(red: 1.0, green: 0.84, blue: 0.0)

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text("Load More Jokes")
                    .font(.headline.weight(.semibold))
                Image(systemName: "arrow.down.circle.fill")
                    .font(.title3)
            }
            .foregroundStyle(.black)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(primaryYellow)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .padding(.top, 8)
    }
}

// MARK: - End of Feed View

struct EndOfFeedView: View {
    var body: some View {
        VStack(spacing: 8) {
            Text("🎉")
                .font(.largeTitle)
            Text("You've seen all the jokes!")
                .font(.headline)
                .foregroundStyle(.secondary)
            Text("Check back later for more laughs")
                .font(.subheadline)
                .foregroundStyle(.tertiary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
    }
}

#Preview {
    NavigationStack {
        JokeFeedView(
            viewModel: JokeViewModel(),
            onCharacterTap: { character in
                print("Tapped: \(character.name)")
            }
        )
        .navigationTitle("All Jokes")
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Jokes on Screen

/// A plain object, so noting each row that scrolls past redraws nothing
@MainActor
private final class JokesOnScreen {
    var ids: Set<UUID> = []
}

// MARK: - Pinned Behind the Feed

/// Keeps the characters where they are while the feed scrolls: the cards below
/// slide up over them, and they fade, shrink a touch and soften as that happens,
/// so nothing shows through or between the cards. Pulling down past the top moves
/// them with the page as usual.
///
/// Done as a visual effect read straight from the scroll geometry, so scrolling
/// sets no state and re-renders nothing.
private struct PinnedBehindFeed: ViewModifier {
    /// The feed's scroll content, named so the row can tell how far it has scrolled
    static let feedSpace = "feed"

    /// Nothing changes until the first card has slid up over the names (the 16pt
    /// gap, then the names' own height). The faces then fade as the card crosses
    /// them, and are gone just before it has covered them.
    private static let fadeStart: CGFloat = 36
    private static let fadeDistance: CGFloat = 52

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let reduceMotion = reduceMotion
        content.visualEffect { view, proxy in
            // Where the row sits in the content, less where it is on screen
            let scrolled = proxy.frame(in: .named(Self.feedSpace)).minY
                - proxy.frame(in: .scrollView(axis: .vertical)).minY
            let pinned = max(0, scrolled)
            let progress = min(max(pinned - Self.fadeStart, 0) / Self.fadeDistance, 1)
            // Eased, so the row holds for the first few points and then lets go
            let eased = progress * progress * (3 - 2 * progress)
            return view
                .scaleEffect(reduceMotion ? 1 : 1 - 0.06 * eased, anchor: .top)
                .blur(radius: reduceMotion ? 0 : 2.5 * eased)
                .opacity(1 - eased)
                .offset(y: pinned)
        }
    }
}
