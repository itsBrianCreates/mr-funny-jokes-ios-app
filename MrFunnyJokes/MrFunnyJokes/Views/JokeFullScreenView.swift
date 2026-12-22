import SwiftUI

/// Jokes on the whole screen, one at a time. Next joke, or swiping left, moves to the
/// next joke; Back, or swiping right, goes back; pulling down closes.
///
/// Opened from the Joke of the Day card, the widget, the daily notification, shared
/// links (`mrfunnyjokes.app/j/<id>`) and "Open full screen" on any joke card.
struct JokeFullScreenView: View {
    @ObservedObject var viewModel: JokeViewModel
    /// The joke to open on
    let openedJoke: Joke
    let isJokeOfTheDay: Bool
    /// The list the joke was opened from, which swiping moves through. Without one
    /// (Joke of the Day, widget, notification, shared link) the Home feed follows.
    var list: [Joke] = []
    /// The page the joke was opened on, so its chips don't link back to that page
    var openedFrom: JokeDestination? = nil
    /// The page of cards it grows out of, if it was opened from one
    var zoomSpace: Namespace.ID? = nil
    /// The system appearance, passed in because this view hides the status bar and
    /// paints its own colors
    let isDark: Bool

    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Every joke that can be swiped to, fixed when the screen opens
    @State private var queue: [Joke] = []
    @State private var index = 0
    /// How far the pages have been dragged sideways
    @State private var dragOffset: CGFloat = 0
    /// True while a page change is sliding into place
    @State private var isSettling = false
    @State private var pageWidth: CGFloat = 0
    /// Stands in for `zoomSpace` when there is no card to grow out of
    @Namespace private var noCards
    /// False until the first page turn
    @State private var hasMoved = false

    private var jokes: [Joke] { queue.isEmpty ? [openedJoke] : queue }
    private var hasNext: Bool { index < jokes.count - 1 }
    private var hasPrevious: Bool { index > 0 }

    /// The joke on screen and the one on each side of it
    private var window: [(position: Int, joke: Joke)] {
        (max(index - 1, 0)...min(index + 1, jokes.count - 1)).map { ($0, jokes[$0]) }
    }

    var body: some View {
        GeometryReader { geometry in
            // The whole screen's width, safe area included: pages are painted edge to
            // edge, so that is how far apart they sit. The side safe area is read
            // here, once, and ignored for everything inside. A page that reads it
            // itself gets a different answer as it slides (the closed iPhone Duo's
            // corner camera narrows one side only), which re-wrapped its text mid
            // slide and let the next joke show at the right edge.
            let insets = geometry.safeAreaInsets
            let width = geometry.size.width + insets.leading + insets.trailing
            pages(width: width, leadingInset: insets.leading, trailingInset: insets.trailing)
                .frame(width: width)
                .ignoresSafeArea(.container, edges: .horizontal)
                // Behind a page pulled past the end of the list
                .background {
                    JokePalette.palette(for: jokes[index].teller).fullScreenColors(isDark: isDark).background
                        .ignoresSafeArea()
                }
                .onChange(of: width, initial: true) { _, width in pageWidth = width }
        }
        .gesture(
            SidewaysPan { translation in
                guard !isSettling else { return }
                // Nothing that way: the page gives a little, then springs back
                let isBlocked = translation < 0 ? !hasNext : !hasPrevious
                dragOffset = isBlocked ? translation / 3 : translation
            } onEnded: { translation, projected in
                guard !isSettling else { return }
                if hasNext, translation < -80 || (dragOffset < 0 && projected < -pageWidth / 2) {
                    move(by: 1)
                } else if hasPrevious, translation > 80 || (dragOffset > 0 && projected > pageWidth / 2) {
                    move(by: -1)
                } else {
                    withAnimation(.snappy(duration: 0.25)) { dragOffset = 0 }
                }
            }
        )
        .statusBarHidden()
        .environment(\.currentJokeDestination, openedFrom)
        .onAppear(perform: buildQueue)
        .accessibilityAction(.escape) { dismiss() }
        // Follows the reader: closing goes to the card of the joke on screen
        .navigationTransition(.zoom(sourceID: jokes[index].id, in: zoomSpace ?? noCards))
    }

    /// The joke on screen with its neighbours a screen's width to each side
    private func pages(width: CGFloat, leadingInset: CGFloat, trailingInset: CGFloat) -> some View {
        ZStack {
            ForEach(window, id: \.joke.id) { entry in
                JokeFullScreenPage(
                    viewModel: viewModel,
                    openedJoke: entry.joke,
                    isJokeOfTheDay: isJokeOfTheDay(entry.joke),
                    isDark: isDark,
                    isCurrent: entry.position == index,
                    isOpening: !hasMoved,
                    leadingInset: leadingInset,
                    trailingInset: trailingInset,
                    onNext: entry.position < jokes.count - 1 ? { move(by: 1) } : nil,
                    onPrevious: entry.position > 0 ? { move(by: -1) } : nil
                )
                .offset(x: CGFloat(entry.position - index) * width + dragOffset)
                .accessibilityHidden(entry.position != index)
            }
        }
    }

    private func isJokeOfTheDay(_ joke: Joke) -> Bool {
        if let id = joke.firestoreId, id == viewModel.jokeOfTheDay?.firestoreId { return true }
        return isJokeOfTheDay && joke.id == openedJoke.id
    }

    /// The list the joke came from, opened at that joke; otherwise the joke followed
    /// by the Home feed. Set once, so nothing reorders while the reader swipes.
    private func buildQueue() {
        guard queue.isEmpty else { return }
        var seen = Set<UUID>()
        let source = list.contains { $0.id == openedJoke.id } ? list : [openedJoke] + viewModel.homeFeedOrder
        queue = source.filter { seen.insert($0.id).inserted }
        index = queue.firstIndex { $0.id == openedJoke.id } ?? 0
    }

    /// Slides to the next (1) or previous (-1) joke
    private func move(by step: Int) {
        guard !isSettling, jokes.indices.contains(index + step) else { return }
        HapticManager.shared.lightTap()
        let land = {
            // Swap which joke is in the middle and put the pages back, in one step
            // with no animation, so nothing is seen to jump
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                index += step
                dragOffset = 0
            }
            isSettling = false
            hasMoved = true
            viewModel.markJokeImpression(jokes[index])
        }
        guard !reduceMotion, pageWidth > 0 else {
            land()
            return
        }
        isSettling = true
        withAnimation(.snappy(duration: 0.3)) {
            dragOffset = -CGFloat(step) * pageWidth
        } completion: {
            land()
        }
    }
}

// MARK: - Sideways Pan

/// The drag that turns the page. Only sideways drags are its business; anything else
/// is left to the system, whose zoom closes the screen on a pull down, following the
/// finger. That zoom also closes on a swipe to the right, which here means "back one
/// joke", so this has to win: every other pan waits until this one has passed on the
/// drag. SwiftUI's `DragGesture` has no say over the system's, hence UIKit.
private struct SidewaysPan: UIGestureRecognizerRepresentable {
    /// How far, so far
    let onChanged: (CGFloat) -> Void
    /// How far, and how far it would have coasted
    let onEnded: (_ translation: CGFloat, _ projected: CGFloat) -> Void

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let translation = pan.translation(in: pan.view).x
        switch pan.state {
        case .began, .changed:
            onChanged(translation)
        case .ended:
            onEnded(translation, translation + pan.velocity(in: pan.view).x * 0.25)
        case .cancelled, .failed:
            onEnded(0, 0)
        default:
            break
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y)
        }

        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldBeRequiredToFailBy other: UIGestureRecognizer
        ) -> Bool {
            other is UIPanGestureRecognizer
        }
    }
}

// MARK: - One Joke

/// A joke on the whole screen, in its teller's color, with nothing behind the words. It opens on the setup; a tap
/// anywhere pops the punchline in. Knock-knock jokes play out as a chat.
private struct JokeFullScreenPage: View {
    @ObservedObject var viewModel: JokeViewModel
    /// The joke as it was when opened. Ratings, saves and counts are read fresh
    /// from the view model on every render.
    let openedJoke: Joke
    let isJokeOfTheDay: Bool
    /// The system appearance, passed in because this view hides the status bar and
    /// paints its own colors
    let isDark: Bool
    /// True for the joke on screen, false for the neighbours waiting at its sides
    let isCurrent: Bool
    /// True until the reader turns a page: this joke arrived with the screen itself,
    /// growing out of its card
    let isOpening: Bool
    /// The screen's side safe area (the closed iPhone Duo's corner camera), which
    /// only the top buttons keep clear of
    let leadingInset: CGFloat
    let trailingInset: CGFloat
    /// Slides to the joke after this one; nil on the last
    let onNext: (() -> Void)?
    /// Slides back to the joke before this one; nil on the first
    let onPrevious: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.isWideLayout) private var isWideLayout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openJokes) private var openJokes
    @Environment(\.currentJokeDestination) private var currentDestination

    /// Setup type size. Grows with the reader's text size, then steps down to fit.
    @ScaledMetric(relativeTo: .largeTitle) private var typeSize: CGFloat = 46

    @State private var reveal: JokeReveal = .setup
    /// The second beat of the reveal: a moment after the punchline lands, the
    /// teller's name fades out and the chips fade in
    @State private var hasSettled = false
    /// The entrance, in two beats: the teller's picture pops in, then the joke
    /// rises into place. The page's color and its buttons slide in with the swipe;
    /// these wait until the page has landed. When the screen opens, the joke is
    /// already in place, because it grows out of the card that shows it, and only the
    /// picture waits.
    @State private var tellerIsIn = false
    @State private var jokeIsIn = false

    /// Knock-knock: how many chat lines are out, whether the next one waits on the
    /// reader's tap, and the knock that shakes the first bubble
    @State private var chatLinesOut = 0
    @State private var awaitsTap = true
    @State private var knocks: CGFloat = 0
    @State private var showingStylePicker = false

    private var joke: Joke {
        viewModel.joke(matching: openedJoke) ?? openedJoke
    }

    private var surface: JokeShareService.Surface { .fullScreen }

    private var palette: JokePalette { .palette(for: joke.teller) }

    /// Light: the character's color edge to edge, with dark ink. Dark: near black,
    /// with the character's color kept for the punchline.
    private var colors: JokeSurfaceColors {
        palette.fullScreenColors(isDark: isDark)
    }

    private var isFullyRevealed: Bool {
        reveal == .all || !joke.hasPunchline
    }

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                colors.background
                    .ignoresSafeArea()

                // A camera in a corner (iPhone Duo, closed) makes the safe area
                // narrower all the way down. Only the top buttons need to stay clear
                // of it; the joke and the actions use the whole width, which is
                // this view's width: the pager has already ignored the side safe area.
                let insets = geometry.safeAreaInsets
                let fullWidth = geometry.size.width
                VStack(alignment: .leading, spacing: 0) {
                    topBar
                        // No status bar or notch above the buttons to space them
                        .padding(.top, insets.top < 20 ? 24 : 8)
                        .padding(.leading, leadingInset)
                        .padding(.trailing, trailingInset)
                    if isWideLayout {
                        // A wide window (iPhone Duo, open) is short, so nothing is
                        // stacked under the joke but the actions: Back and Next sit at
                        // the left and right edges, under the thumbs of two hands, with
                        // the joke one column between them
                        let width = Self.wideColumnWidth(in: fullWidth)
                        HStack(spacing: 0) {
                            backButton
                            VStack(spacing: 0) {
                                VStack(alignment: .leading, spacing: 0) {
                                    // The joke is centered in the space above the chips
                                    VStack(alignment: .leading, spacing: 8) {
                                        jokeOfTheDayLabel
                                        fittedJoke(width: width)
                                    }
                                    .frame(maxHeight: .infinity)
                                    .risingIn(jokeIsIn)
                                    links
                                        .padding(.vertical, 10)
                                }
                                .frame(maxWidth: width, alignment: .leading)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                // As wide as the joke's column, so the first button
                                // lines up with the chips and the joke above it
                                actionRow
                                    .frame(maxWidth: width)
                                    .padding(.bottom, 20)
                            }
                            nextButton
                        }
                    } else {
                        // Room for the teller's name under their picture
                        Color.clear.frame(height: 36)
                        jokeOfTheDayLabel
                            .padding(.bottom, 6)
                            .risingIn(jokeIsIn)
                        fittedJoke(width: fullWidth - 48)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                            .risingIn(jokeIsIn)
                        links
                            .padding(.top, 8)
                            .padding(.bottom, 10)
                        actionRow
                        HStack(spacing: 12) {
                            backButton
                            nextButton
                        }
                        .padding(.top, 10)
                        .padding(.bottom, 8)
                    }
                }
                .padding(.horizontal, isWideLayout ? 32 : 24)
                // The buttons, labels and chips stop growing at the first
                // accessibility text size. Past that they overflowed their shapes and
                // took the room the joke needs. The joke's own type (`typeSize`) is
                // read outside this cap, so it keeps growing with the reader's setting.
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }
            .contentShape(Rectangle())
            .onTapGesture { revealNext() }
        }
        .fullScreenCover(isPresented: $showingStylePicker) {
            ShareStylePickerView(joke: joke, surface: .stylePicker)
        }
        .onAppear {
            if !joke.hasPunchline {
                reveal = .all
                hasSettled = true
            }
            if let script = chatScript {
                // Opens on the teller's first line: "Knock, knock."
                chatLinesOut = script.firstIndex { $0.isReply } ?? script.count
            }
            if isCurrent { enter() }
            viewModel.refreshCounts(for: joke)
        }
        .onChange(of: isCurrent) { _, isCurrent in
            if isCurrent {
                enter()
            } else {
                // Off screen now: ready to make its entrance again
                tellerIsIn = false
                jokeIsIn = false
            }
        }
        .accessibilityAction(named: "Show punchline") { revealNext() }
        .accessibilityAction(named: "Next joke") { onNext?() }
        .accessibilityAction(named: "Previous joke") { onPrevious?() }
    }

    // MARK: - Entrance

    /// Plays when this joke becomes the one on screen. The joke is what the reader
    /// came for, so it is in place under a fifth of a second after the page lands;
    /// the picture's bounce finishes just behind it. When the screen opens, the
    /// picture waits until it has finished growing: a bounce during that is lost.
    private func enter() {
        guard !reduceMotion else {
            tellerIsIn = true
            jokeIsIn = true
            return
        }
        let pop = Animation.bouncy(duration: 0.26, extraBounce: 0.2)
        guard !isOpening else {
            jokeIsIn = true
            withAnimation(pop.delay(Self.openingDuration)) { tellerIsIn = true }
            knock(after: Self.openingDuration)
            return
        }
        withAnimation(pop) { tellerIsIn = true }
        withAnimation(.snappy(duration: 0.16).delay(0.02)) { jokeIsIn = true }
        knock()
    }

    /// How long the screen takes to grow out of its card, near enough
    private static let openingDuration: Double = 0.4

    // MARK: - Knock-Knock

    /// The joke as a back-and-forth, when it is a knock-knock with lines for the
    /// person at the door. The reader plays that person: each tap says their line
    /// ("Who's there?", "Dishes who?") and the teller answers by itself, so the
    /// whole joke is two taps.
    private var chatScript: [(text: String, isReply: Bool)]? {
        guard joke.category == .knockKnock else { return nil }
        let script = JokeArtwork.chatScript(for: joke)
        return script.contains { $0.isReply } ? script : nil
    }

    /// Two thuds and two shakes of the first bubble, once the page has landed.
    /// Only for a knock-knock nobody has answered yet.
    private func knock(after wait: Double = 0) {
        guard let script = chatScript, reveal != .all,
              chatLinesOut <= (script.firstIndex { $0.isReply } ?? 0) else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(wait + 0.22))
            guard isCurrent else { return }
            HapticManager.shared.rigid()
            if !reduceMotion {
                withAnimation(.linear(duration: 0.34)) { knocks += 1 }
            }
            try? await Task.sleep(for: .seconds(0.17))
            HapticManager.shared.rigid()
        }
    }

    /// The same two words on every knock-knock, for both taps: the reader is
    /// replying to the teller. Every other joke says "Tap for the punchline".
    private var tapHintText: String {
        chatScript == nil ? "Tap for the punchline" : "Tap to reply"
    }

    /// One tap of a knock-knock: the reader's line pops in, then the teller's
    /// answer follows by itself. The last answer is the punchline.
    private func sayNextLine(script: [(text: String, isReply: Bool)], pop: Animation) {
        guard awaitsTap else { return }
        guard let reply = script.indices.dropFirst(chatLinesOut).first(where: { script[$0].isReply }) else {
            withAnimation(pop) {
                chatLinesOut = script.count
                reveal = .all
            }
            Task { @MainActor in await settle() }
            return
        }
        // The answer runs up to the reader's next line, or to the end
        let answerEnd = script.indices.dropFirst(reply + 1).first { script[$0].isReply } ?? script.count
        awaitsTap = false
        withAnimation(pop) { chatLinesOut = reply + 1 }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(0.4))
            HapticManager.shared.mediumImpact()
            let isLast = answerEnd == script.count
            withAnimation(pop) {
                chatLinesOut = answerEnd
                if isLast { reveal = .all }
            }
            if isLast {
                await settle()
            } else {
                awaitsTap = true
            }
        }
    }

    // MARK: - Top

    /// Close on the left, the teller's picture in the middle, Save on the right: one
    /// button each side, so the row is balanced. Copy is not on this screen; it is
    /// under press and hold on a joke card.
    private var topBar: some View {
        HStack(spacing: 10) {
            Button {
                dismiss()
            } label: {
                chromeIcon("xmark")
            }
            .accessibilityLabel("Close")

            Spacer()

            Button {
                viewModel.saveJoke(joke)
            } label: {
                chromeIcon(joke.isSaved ? "bookmark.fill" : "bookmark")
            }
            .accessibilityLabel(joke.isSaved ? "Saved" : "Save")
            .accessibilityAddTraits(joke.isSaved ? .isSelected : [])
        }
        .buttonStyle(.plain)
        .overlay {
            tellerPicture
                .scaleEffect(tellerIsIn ? 1 : 0.4)
                .opacity(tellerIsIn ? 1 : 0)
        }
        // Hangs under the row without taking space in it
        .overlay(alignment: .bottom) {
            tellerLabel
                .alignmentGuide(.bottom) { $0[.top] - 7 }
        }
    }

    /// The teller's name as a small caption under their picture. There when the
    /// joke opens; it fades out a moment after the punchline lands, as the chips
    /// fade in (`settle`). A joke with no punchline keeps it.
    @ViewBuilder
    private var tellerLabel: some View {
        if let teller = joke.teller {
            Text(teller.name)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(colors.text.opacity(0.85))
                .lineLimit(1)
                .fixedSize()
                .opacity(joke.hasPunchline && hasSettled ? 0 : 1)
                .opacity(tellerIsIn ? 1 : 0)
                // The picture above already reads the name out
                .accessibilityHidden(true)
        }
    }

    private func chromeIcon(_ systemName: String) -> some View {
        Image(systemName: systemName)
            .font(.body.weight(.bold))
            .contentTransition(.symbolEffect(.replace))
            .foregroundStyle(colors.text)
            .frame(width: 44, height: 44)
            .background(colors.text.opacity(0.12), in: Circle())
    }

    /// Who tells it: just their picture, the size of the buttons beside it, in the
    /// middle of the top row. No name and no line of its own above the joke: the
    /// page's color and the face already say who it is.
    ///
    /// Tapping it closes this screen and opens the teller's page, unless the joke was
    /// opened from that page.
    @ViewBuilder
    private var tellerPicture: some View {
        if let teller = joke.teller {
            let picture = Image(teller.imageName)
                .resizable()
                .scaledToFill()
                .frame(width: 44, height: 44)
                .clipShape(Circle())
                // No ring: the picture is lifted off the page by a soft shadow, a
                // tight one for the edge and a wide one for the height
                .shadow(color: .black.opacity(isDark ? 0.5 : 0.16), radius: 1.5, y: 1)
                .shadow(color: .black.opacity(isDark ? 0.6 : 0.22), radius: 9, y: 5)
            let name = isJokeOfTheDay ? "Joke of the Day, \(teller.name)" : teller.name
            if let openJokes, currentDestination != .character(teller) {
                Button {
                    HapticManager.shared.lightTap()
                    AnalyticsService.shared.logCharacterSelected(characterId: teller.id)
                    openJokes(.character(teller))
                } label: {
                    picture
                }
                .buttonStyle(.plain)
                .accessibilityLabel(name)
                .accessibilityHint("Opens more jokes from \(teller.name)")
            } else {
                picture
                    .accessibilityElement()
                    .accessibilityLabel(name)
            }
        }
    }

    // MARK: - Joke

    /// "Joke of the Day", small, over the joke it describes. It is a line of the
    /// joke, not of the header, so the header is the same for every joke.
    @ViewBuilder
    private var jokeOfTheDayLabel: some View {
        if isJokeOfTheDay {
            Text("Joke of the Day")
                .font(.footnote.weight(.bold))
                .foregroundStyle(colors.text.opacity(0.85))
                // The teller's picture already reads this out
                .accessibilityHidden(true)
        }
    }

    /// The joke at the largest type that fits; one too long for the screen scrolls
    private func fittedJoke(width: CGFloat) -> some View {
        // A long word caps the type, so it is never broken across lines
        let largest = JokeArtwork.largestSizeKeepingWordsWhole(for: joke, width: width, upTo: typeSize)
        let smallest = min(typeSize * 0.52, largest)
        return ViewThatFits(in: .vertical) {
            ForEach(LargestThatFits<JokeArtwork>.ladder(from: largest, downTo: smallest), id: \.self) { size in
                artwork(size: size)
            }
            ScrollView {
                artwork(size: smallest)
                    .padding(.bottom, 16)
            }
            .scrollIndicators(.hidden)
        }
    }

    /// Wide windows: lines of a readable length, clear of Back and Next at the edges
    private static func wideColumnWidth(in width: CGFloat) -> CGFloat {
        min(width * 0.7, 700, width - 2 * (32 + Self.navButtonSize + 24))
    }

    private func artwork(size: CGFloat) -> some View {
        JokeArtwork(
            joke: joke,
            colors: colors,
            size: size,
            reveal: joke.hasPunchline ? reveal : .all,
            // No picture beside the bubbles: the teller is at the top of the screen,
            // and the bubbles get the width
            showsAvatars: false,
            pillShadow: false,
            // Where the next line is about to land. Not while the teller is answering.
            showsTapHint: awaitsTap,
            tapHintText: tapHintText,
            visibleChatLines: chatScript == nil ? nil : chatLinesOut
        )
        .modifier(KnockShake(knocks: knocks))
    }

    private func revealNext() {
        guard !isFullyRevealed else { return }
        // A short spring with a clear overshoot: the punchline lands in a quarter of
        // a second and still bounces. (`.snappy` is as quick but has almost no
        // bounce; the default `.bouncy` takes half a second.)
        let pop: Animation = reduceMotion ? .easeOut(duration: 0.15) : .bouncy(duration: 0.25, extraBounce: 0.12)
        guard chatScript == nil || awaitsTap else { return }
        HapticManager.shared.mediumImpact()
        viewModel.markJokeViewed(joke)

        if let script = chatScript {
            sayNextLine(script: script, pop: pop)
        } else {
            withAnimation(pop) { reveal = .all }
            Task { @MainActor in await settle() }
        }
    }

    /// The punchline lands alone: it is what the tap was for. Once it has, the
    /// teller's name fades out and the chips fade in together, with a plain fade
    /// so they don't compete with it.
    private func settle() async {
        try? await Task.sleep(for: .seconds(0.45))
        withAnimation(.easeInOut(duration: 0.3)) { hasSettled = true }
    }

    // MARK: - More Like This

    /// Teller, joke type and topics as chips; each closes this screen and opens that
    /// page of jokes. Hidden until the punchline is out, since a topic can give it
    /// away, but its space is kept so nothing moves on reveal.
    private var links: some View {
        // Chips take the punchline's colors. In light mode the white is at 80%, so
        // the character's color tints them and they sit behind the punchline; in
        // dark they are the character's color with the ink.
        JokeLinksRow(
            joke: joke,
            tint: colors.text,
            chipFill: isDark ? colors.pill : colors.pill.opacity(Self.chipWhiteOpacity),
            chipText: colors.pillText
        )
            .opacity(hasSettled ? 1 : 0)
            .allowsHitTesting(hasSettled)
            .accessibilityHidden(!hasSettled)
    }

    // MARK: - Funny, Not funny, Share, Image

    /// Both votes with their counts, then the two ways to send the joke, each a
    /// round button with its count or name under it. They are spread edge to edge:
    /// the first lines up with the chips and Back on the left, the last with the
    /// end of Next on the right, whatever the screen's width. Save is at the top right.
    private var actionRow: some View {
        let counts = viewModel.counts(for: joke)
        let circle = colors.text.opacity(0.12)
        return HStack(spacing: 0) {
            LaughButton(
                isOn: joke.userRating == 5,
                label: JokeEngagement.compact(counts.laughs),
                tint: colors.text,
                circle: circle
            ) { isOn in
                viewModel.laugh(joke, isOn: isOn, surface: surface.rawValue)
            }

            Spacer(minLength: 8)

            HorribleButton(
                isOn: joke.userRating == 1,
                label: JokeEngagement.compact(counts.horribles),
                tint: colors.text,
                isInline: false,
                circle: circle
            ) {
                HapticManager.shared.selection()
                viewModel.toggleNotFunny(joke, surface: surface.rawValue)
            }

            Spacer(minLength: 8)

            Button {
                JokeShareService.shared.share(joke, from: surface)
            } label: {
                StackedActionLabel(
                    systemImage: "square.and.arrow.up",
                    label: JokeEngagement.compact(counts.shares),
                    tint: colors.text,
                    circle: circle
                )
            }
            .accessibilityLabel("Share")
            .accessibilityValue("\(counts.shares) shares")

            Spacer(minLength: 8)

            Button {
                HapticManager.shared.lightTap()
                showingStylePicker = true
            } label: {
                StackedActionLabel(systemImage: "photo", label: "Image", tint: colors.text, circle: circle)
            }
        }
        .buttonStyle(.plain)
    }

    // MARK: - Back and Next

    private static let navButtonSize: CGFloat = 56

    /// How white a chip is in light mode
    private static let chipWhiteOpacity: Double = 0.8

    /// Back and Next are just arrows. On a phone they are two wide buttons side by
    /// side, each half the row; on a wide window, round ones at the left and right
    /// edges. The two look the same: nothing on the screen is louder than the joke
    /// and its punchline. At the end of the list a button keeps its shape, fainter,
    /// with a dimmed arrow: fading the whole button made it vanish in dark mode.
    private var nextButton: some View {
        Button {
            onNext?()
        } label: {
            Image(systemName: "arrow.right")
                .navButtonFrame(isWide: isWideLayout, size: Self.navButtonSize)
                .font(.title3.weight(.bold))
                .foregroundStyle(colors.text.opacity(onNext == nil ? 0.35 : 1))
                .background(colors.text.opacity(onNext == nil ? 0.06 : 0.14), in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(onNext == nil)
        .accessibilityLabel("Next joke")
    }

    private var backButton: some View {
        Button {
            onPrevious?()
        } label: {
            Image(systemName: "arrow.left")
                .font(.title3.weight(.bold))
                .foregroundStyle(colors.text.opacity(onPrevious == nil ? 0.35 : 1))
                .navButtonFrame(isWide: isWideLayout, size: Self.navButtonSize)
                .background(colors.text.opacity(onPrevious == nil ? 0.06 : 0.14), in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(onPrevious == nil)
        .accessibilityLabel("Previous joke")
    }
}

/// Two quick shakes side to side for each knock
private struct KnockShake: GeometryEffect {
    var knocks: CGFloat

    var animatableData: CGFloat {
        get { knocks }
        set { knocks = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 6 * sin(knocks * .pi * 4), y: 0))
    }
}

private extension View {
    /// A round button on a wide window; half the row on a phone
    @ViewBuilder
    func navButtonFrame(isWide: Bool, size: CGFloat) -> some View {
        if isWide {
            frame(width: size, height: size)
        } else {
            frame(maxWidth: .infinity, minHeight: size)
        }
    }

    /// Comes up a short way into its place as it fades in
    func risingIn(_ isIn: Bool) -> some View {
        offset(y: isIn ? 0 : 12).opacity(isIn ? 1 : 0)
    }
}

// MARK: - Opening

/// A joke to show full screen
struct FullScreenJoke: Identifiable {
    let joke: Joke
    let isJokeOfTheDay: Bool
    /// The list it was opened from, to swipe through
    var list: [Joke] = []
    /// The page it was opened on
    var openedFrom: JokeDestination? = nil
    /// The page of cards it grows out of (`jokeZoomSpace`); nil from a link, a widget
    /// or the notification, where there is no card
    var zoomSpace: Namespace.ID? = nil

    var id: UUID { joke.id }
}

/// Opens a joke full screen over whatever is showing. Set once in `MainContentView`.
struct OpenFullScreenJokeAction {
    let action: (FullScreenJoke) -> Void

    /// `list` is the list the joke is in, which swiping then moves through; `from`
    /// is the page that list is on (`\.currentJokeDestination`)
    func callAsFunction(_ joke: Joke, isJokeOfTheDay: Bool = false, list: [Joke] = [], from page: JokeDestination? = nil) {
        action(FullScreenJoke(joke: joke, isJokeOfTheDay: isJokeOfTheDay, list: list, openedFrom: page))
    }
}

// MARK: - Zoom from the Card

/// A page of joke cards. A joke opened from it grows out of its card, and shrinks
/// back into the card of whichever joke is showing when it closes. Each page has a
/// space of its own: the same joke can be on two pages that are alive at once.
private struct JokeZoomSpace: ViewModifier {
    let given: Namespace.ID?
    @Namespace private var own
    private var space: Namespace.ID { given ?? own }
    @Environment(\.openFullScreenJoke) private var openFullScreenJoke

    func body(content: Content) -> some View {
        content
            .environment(\.jokeZoomSpace, space)
            .environment(\.openFullScreenJoke, openFullScreenJoke.map { open in
                OpenFullScreenJokeAction { opened in
                    var opened = opened
                    // A page inside another keeps its own
                    opened.zoomSpace = opened.zoomSpace ?? space
                    open.action(opened)
                }
            })
    }
}

private struct JokeZoomSource: ViewModifier {
    let joke: Joke
    let cornerRadius: CGFloat
    @Environment(\.jokeZoomSpace) private var space

    func body(content: Content) -> some View {
        if let space {
            content.matchedTransitionSource(id: joke.id, in: space) {
                $0.clipShape(RoundedRectangle(cornerRadius: cornerRadius))
            }
        } else {
            content
        }
    }
}

extension View {
    /// Apply to each page that shows joke cards, outside the view that opens them.
    /// A page with two lists that can hold the same joke gives each list a `space`,
    /// or the joke can grow out of the wrong one of its two cards.
    func jokeZoomSpace(_ space: Namespace.ID? = nil) -> some View {
        modifier(JokeZoomSpace(given: space))
    }

    /// Apply to a joke card: the full screen joke grows out of it
    func jokeZoomSource(_ joke: Joke, cornerRadius: CGFloat = 16) -> some View {
        modifier(JokeZoomSource(joke: joke, cornerRadius: cornerRadius))
    }
}

private struct JokeZoomSpaceKey: EnvironmentKey {
    static let defaultValue: Namespace.ID? = nil
}

private struct OpenFullScreenJokeKey: EnvironmentKey {
    static let defaultValue: OpenFullScreenJokeAction? = nil
}

private struct JokePagingListKey: EnvironmentKey {
    static let defaultValue: [Joke] = []
}

extension EnvironmentValues {
    /// The jokes of the list on screen, in order. A joke opened full screen from one
    /// of its cards swipes through these.
    var jokePagingList: [Joke] {
        get { self[JokePagingListKey.self] }
        set { self[JokePagingListKey.self] = newValue }
    }

    /// Set by `jokeZoomSpace()` on each page of cards
    var jokeZoomSpace: Namespace.ID? {
        get { self[JokeZoomSpaceKey.self] }
        set { self[JokeZoomSpaceKey.self] = newValue }
    }

    var openFullScreenJoke: OpenFullScreenJokeAction? {
        get { self[OpenFullScreenJokeKey.self] }
        set { self[OpenFullScreenJokeKey.self] = newValue }
    }
}
