# Mr. Funny Jokes — Claude Code Configuration

## Project Overview

iOS joke app with character personas (Mr. Funny, Mr. Potty, Mr. Bad, Mr. Love, Mr. Sad). SwiftUI + Firebase Firestore backend. Includes home/lock screen widgets, Siri integration, and infinite scroll feeds.

**Platform:** iOS 18.0+ (iPhone only)
**Architecture:** MVVM with SwiftUI
**Backend:** Firebase Firestore + Cloud Functions

---

## Code Conventions

### Class Structure

```swift
@MainActor
final class SomeViewModel: ObservableObject {
    @Published var items: [Item] = []
    @Published private(set) var isLoading = false

    private let service = SomeService.shared
}
```

- **Always** use `@MainActor` on ViewModels
- **Always** use `final class` for ViewModels and Services
- **Always** use `private(set)` for read-only published properties
- **Never** subclass — composition over inheritance

### Naming

| Type | Pattern | Example |
|------|---------|---------|
| ViewModels | `*ViewModel` | `JokeViewModel`, `CharacterDetailViewModel` |
| Views | `*View` | `JokeCardView`, `JokeFeedView` |
| Services | `*Service` | `FirestoreService`, `LocalStorageService` |
| Singletons | `static shared` | `FirestoreService.shared` |

### Haptics

All user interactions trigger haptic feedback:

```swift
HapticManager.shared.lightTap()      // Card interactions
HapticManager.shared.mediumImpact()  // Punchline reveal
HapticManager.shared.selection()     // Ratings
HapticManager.shared.success()       // Copy/share
```

### SwiftUI Guidelines

Use native SwiftUI components. Do not invent custom implementations when a native component exists.

**When custom components are OK:**
- Native components don't support the required design
- Branded visual elements (gradient cards, character avatars)
- Performance requires optimization beyond native capabilities

---

## Architectural Decisions

| Decision | Rationale |
|----------|-----------|
| Widget uses REST API, not Firebase SDK | SDK causes deadlock issue #13070 |
| The widget changes jokes at midnight Eastern (`JokeOfTheDayProvider`, `JokeDay`) | A saved joke counts only if it was saved today in Eastern Time (`JokeDay.isToday`), never by its age: a joke saved yesterday is under 24 hours old at midnight, and that check kept yesterday's joke on the widget all day (fixed 2026-12-10). Each timeline also carries the next two days' jokes, each starting at its midnight, so the widget changes on time when iOS runs the reload late; it still reloads at midnight. When today's joke can't be fetched it shows a stand-in and tries again in 30 minutes. The app's own check (`SharedStorageService.needsUpdate`) uses the same Eastern day |
| Widget deep link: `mrfunnyjokes://jotd` | URL scheme for navigation from widget. Opens today's joke in `JokeFullScreenView` |
| Joke of the Day card (`JokeOfTheDayView`) | "Joke of the Day" in regular weight, the row's size (`JokeCardMetrics.rowFont`) and the row's grey (`JokeCardMetrics.quietColor`), the setup in `.title2` semibold, then one row: the teller's small picture and name on the left, Laugh / Share / More on the right (`InlineJokeActions`). No date, no border, no divider, no "tap" hint. Tapping the joke or the teller opens it full screen through `\.openFullScreenJoke` (one `fullScreenCover` owned by `MainContentView`); the buttons act in place. Horrible lives under More as "Not funny" |
| Feed cards show the two vote counts (`JokeCardLayout`, `InlineVoteCounts`) | Home, Search, topic and character cards end in one row: teller on the left (joke type on a character's page), Laugh and Horrible with their counts on the right, each at least 44 by 44pt. No Share or More on the card: those are on the full screen joke and under press and hold. The text and the left of the row open the joke; a card is not one big button. Counts come from the catalog copy plus this session's changes, so they can trail the live number by up to a week; a lit face shows at least 1. The Joke of the Day and full screen read live |
| One size and one grey for a card row (`JokeCardMetrics`, `FaceIcon`) | The teller's picture and the Laugh and Horrible faces are all 20pt, with `.footnote` text beside them; glyphs like Share are drawn 3pt shorter so they look the same size. The teller's name and the unlit icons and counts are `quietColor` (60% of the text color), so the joke and the picture stand out. Both faces are drawn by `FaceIcon`, unlit and lit, at the same size: an outline until tapped, then a filled yellow laughing face (no tears: they turn to specks at this size), or a red frowning one for Horrible, and the count takes that color. The same two faces are used everywhere a vote shows: the full screen joke, the Me tab, the Top 10 cards and lists, and the burst that floats up from Laugh. No emoji (they draw smaller than the outline) and no `face.smiling` symbol (iOS swaps it for a solid face in dark mode, and it has no frowning partner). |
| Laugh is the Hilarious rating (`LaughButton`) | No new data model: on is `rateJoke(5)`, off clears the rating. A rating change that adds or removes a laugh moves the joke's `likes` by one (`JokeEngagement.likesDelta`, applied in both view models). Before 1.4 nothing wrote `likes`; `scripts/backfill-laughs.js` carried the earlier Hilarious votes over from `rating_events`, one per device, and `--horrible` did the same for `dislikes` (both run 2026-11-25) |
| Counts always show (`JokeEngagement`) | Laugh and Share show their number under the icon, zero included, shortened like 1.2K (`JokeEngagement.compact`). Counts are read live for the Joke of the Day and any joke opened full screen (`JokeViewModel.liveCounts`), kept apart from `jokes` so a catalog merge can't put stale counts back. Count writes never bump `updated_at` |
| Full screen joke (`JokeFullScreenView`) | One look for every character (`JokePalette.fullScreenColors`). Light: a bright version of the teller's color edge to edge (`bright`) with one dark, color-tinted ink (`ink`) for all text, icons and the Next button, and a white punchline. Dark: near black with white text, and the punchline and Next button in `bright` with the ink. The saturated brand colors (red, pink, blue, brown) are too dark for dark text, so `bright` is lighter: ink on it is 5.9:1 or better, and the quieter 85% text 4.8:1 or better; check both when changing a color. Mr. Bad's red (`FF4C41`) is at that limit: any more saturated and small text drops under 4.5:1. Share images use the same colors. No header line above the joke: the teller is just their picture, 44pt like the buttons, in the middle of the top row between Close and Save, with no ring: a soft shadow lifts it off the page (a ring, white or dark, drew too much attention). Knock-knock bubbles on this screen have no picture beside them (`showsAvatars: false`): the teller is at the top, and the bubbles get the width. Pictures on share images still use `JokeSurfaceColors.avatarRing`. Under the picture, a small caption names the teller, the same for every joke. The joke of the day adds a small "Joke of the Day" line directly over the joke text, left-aligned with it, which stays (no date). The reveal is a sequence, not one burst: the tap pops the punchline in alone, and 0.45s later the caption fades out as the chips fade in, with a plain 0.3s fade (`settle`, `hasSettled`). A joke with no punchline keeps the caption and shows its chips from the start. It hangs under the top row as an overlay, with 36pt left above the joke for it. The picture is a button: it closes the screen and opens the teller's page (not when the joke was opened from that page; how: `openFromFullScreen`, see the zoom row). Opens on the setup, a tap anywhere reveals the punchline; the punchline pops in with `.bouncy(duration: 0.25, extraBounce: 0.12)` from 70% size (quick, with a clear overshoot). Until then "Tap for the punchline" pulses at the top left of the punchline's space, right under the setup, with no outline around it (`JokeArtwork.showsTapHint`, drawn as an overlay so nothing moves on reveal). A setup whose ending changes on reveal ("here…" to "here,") always holds both endings, the one not showing drawn clear (`JokeArtwork.setupText`), so its lines never re-wrap. Once the punchline is out, the chips row (`JokeLinksRow`) shows above the actions, each chip a small pill in the punchline's colors (in light mode white at 80%, `chipWhiteOpacity`, so the character's color tints it, with the ink; a wash of the ink behind small text was hard to read); its space is kept beforehand. Nothing is behind a menu. One row at the bottom: Funny and Not funny with their counts, Share, Image, each a 52pt round button (the `circle` option on `LaughButton`, `HorribleButton` and `StackedActionLabel`) with its count or name under it. The four are spread edge to edge, so the first lines up with the chips and Back on the left and the last with the end of Next on the right, on any width. Save is a round button at the top right, across from Close, so the top row is one button, the picture, one button. Six in the bottom row was too tight on small phones and at large text sizes. Copy is not on this screen (two buttons on the right threw the row off balance); plain-text copy is under press and hold on a card. The controls, labels and chips stop growing at the first accessibility text size (`.dynamicTypeSize(...accessibility1)`), where they would overflow and squeeze the joke; the joke's own type keeps growing. The setup text and the hint are pulled left a point or two so their ink lines up with the buttons and the picture. Under it Back and Next, just arrows with no words: two wide buttons side by side, each half the row, in the same quiet tint (no filled primary button: nothing on the screen is louder than the joke and its punchline); each is dimmed at the end of the list. Opened by tapping any joke card, and from the widget, the daily notification and shared links. Next joke, or swiping left, slides to the next joke and Back, or swiping right, goes back: through the list the joke was opened from (`\.jokePagingList`, set by Home, Me, Search, topic and character pages), otherwise through the Home feed's order with no type filter (`homeFeedOrder`). The order is fixed when the screen opens. A new joke makes a two-beat entrance once its page has landed (`enter`, driven by `isCurrent`): the page's color and buttons slide in with the swipe, then the teller's picture pops in with a bounce while the name and the joke rise 12pt into place, the joke first: it is settled under a fifth of a second after landing, the picture's bounce just behind it; with Reduce Motion nothing is staged. When the screen itself opens (`isOpening`), the joke is in place from the first frame, because it grows out of its card, and only the picture and name wait (`openingDuration`, 0.4s). A page that leaves the screen resets, so going back replays it. Only the joke on screen and its two neighbours are built (`JokeFullScreenPage`). Status bar hidden, pull down to close (the system's, see the zoom row). On a wide window (`isWideLayout`, iPhone Duo open) the screen is short, so Back and Next are round arrows at the left and right edges, under the thumbs of two hands, instead of a second row; the header and joke are one column centered between them (70% of the width, 700pt at most) with the action row centered under it. Closed, the Duo's corner camera narrows the safe area all the way down; only the top buttons (Close, Save) stay clear of it, and the joke and actions use the whole width. The pager reads the side safe area once and ignores it for the pages (`leadingInset` / `trailingInset` are passed down): a page that read it itself got a different answer while sliding, so text re-wrapped and the next joke showed at the right edge. There is no More menu here |
| A joke grows out of its card and shrinks back into it (`jokeZoomSpace`, `jokeZoomSource`, `SidewaysPan`) | iOS's own zoom (`.navigationTransition(.zoom)` on the `fullScreenCover`), so the pull down follows the finger and there is no closing gesture of ours. It closes into the card of the joke on screen, not the one that was opened; from a link, the widget or the notification there is no card, and it grows from the middle. With Reduce Motion iOS fades instead. A new page of joke cards needs `.jokeZoomSpace()` outside the view that opens them, and each card `.jokeZoomSource(joke)`; without them the joke still opens, from the middle. Two lists on one page that can hold the same joke each need a space (`jokeZoomSpace(_:)`): the Top 10 shows both lists side by side on a wide window, and a joke in both grew out of the wrong card. The zoom also closes on a swipe right, which here means Back, so paging is a UIKit pan (`SidewaysPan`) that every other pan waits for; a SwiftUI `DragGesture` can't outrank the system's. A chip or the teller's picture (`openFromFullScreen` in `MainContentView`) puts the page in first, unanimated and unseen under the joke, then closes the joke: both moving at once crossed each other |
| The splash is one picture with the launch screen, and its faces fly to Home (`SplashScreenView`, `SplashHandoff`, `RootView`) | `LaunchScreen.storyboard` and the splash draw the same two images (`LaunchTitle`, `LaunchBackground` in `Assets.xcassets/Launch`, made by `swift scripts/make-launch-images.swift`), at the same offset (-140 in both), so the title never blinks. Change one and change the other; iOS caches launch screens, so delete the app to see a new one. The faces start only once Home is built (`homeIsBuilt`), or building it eats their entrance, then fly to the character row's real places, which Home reports while it keeps its own hidden. Their path is worked out from the clock in a `TimelineView`; an `.animation` there jumped to its end. With Reduce Motion, or when a link opens another tab, they fade out. Timing was matched to the earlier splash (2.8s from tap to Home in the simulator). The loading message shows only on a start slower than 0.8s |
| Knock-knock is two taps on the full screen (`chatScript`, `sayNextLine`) | The reader plays the person at the door. It opens on "Knock, knock." with two rigid haptics and two shakes of the bubble (`knock`, `KnockShake`). Each tap says the reader's line ("Who's there?", then "Dishes who?") and the teller answers by itself 0.4s later; the second answer is the punchline, followed by the usual settle. The hint is "Tap to reply" for both taps on every knock-knock (not worded per joke), is hidden while the teller answers, and taps are ignored then. `JokeArtwork.visibleChatLines` shows the chat a line at a time; share images and cards still show whole jokes. A knock-knock with no door lines falls back to the one-tap reveal |
| One joke layout for screen and image (`JokeArtwork`) | Setup in heavy rounded type and the punchline in a tilted pill; knock-knock jokes become chat bubbles, chosen from the joke type. Every measurement hangs off one type size and `LargestThatFits` steps that size down until the joke fits, so a one-liner is a poster and a long joke still fits. Unrevealed parts keep their space, so nothing moves on reveal. A long punchline loses its tilt |
| Share cards (`JokeShareCardView`) | Styles Bold, Light, Dark, Big face in the full screen joke's colors, so an image looks like the screen: Bold and Big face are its light mode, Dark its dark mode, Light is the ink on white with the punchline in the teller's color. Big face shows the teller cut out of their photo, standing on the card's color in the lower right with no circle or edge (`<imageName>Cutout` assets, made from the square photos by `swiftc scripts/cutout-characters.swift`, then `./cutout-characters in.png out.png`; re-run it when a character's photo changes). Mr. Sad's photo is 300px against 900px for the others, so he is soft at this size; Square 1080x1080 and Story 1080x1920 (text kept clear of the top 270 and bottom 300). Laid out at export size and rendered with `ImageRenderer`; `ShareCardPreview` scales the same view down. Footer is the teller and `mrfunnyjokes.app`, never the app name. Last style and format are remembered (`ShareCardPreferences`) |
| Every Share sends an image and a link (`JokeShareService`) | The card image plus `https://mrfunnyjokes.app/j/<firestoreId>`, from the Joke of the Day, the full screen view, the style picker and a card's press and hold menu. Copy stays plain text. A completed share sheet or a Copy adds one to the joke's `shares` (`countShare`); a cancelled sheet adds nothing |
| Share links are Universal Links | `applinks:mrfunnyjokes.app` (Associated Domains) for `/j/*`. With the app, the link opens that joke full screen; without it, a web page built on request by the `jokePage` Cloud Function behind Firebase Hosting (`functions/joke-page.js`, `hosting/public`) with a "Get the app" button (`ct=share_card`). An unknown ID opens Home, or the home page on the web |
| The website has the app's browse pages (`functions/site.js`, `functions/joke-page.js`) | So people can find the jokes from a search engine, not only from a shared link. Home (`/`) shows today's joke, the top three of the Top 10, the in-season topic, the characters, joke types and topics. `/top-10` is the app's Top 10 (`weekly_rankings/all_time`, read every 10 minutes; from the catalog's counts when that document is missing) and `/top-10/not-funny` the other list. `/joke-of-the-day` is the same joke as the app and widget (`daily_jokes/<date>`; with no document, one picked from the date). List pages: `/dad-jokes`, `/knock-knock-jokes`, `/pickup-lines`, `/mr-funny` and the other four characters, and `/jokes/<topic>` for the Search tab's topics (`TOPICS` in `joke-page.js` mirrors `JokeTopic.all`; keep them in step; a topic needs 15 jokes, as in the app). A list shows 50 jokes as cards, most laughed-at first and out-of-season holiday jokes last, and a tap opens the punchline in place (`<details>`, no script); more pages are `?page=2`. Every `/j/<id>` page shows chips to its type and up to two topics and "Next joke" once the punchline is out, and four "More jokes" under it. Next is the following joke in ID order, so the Next links pass through every joke once. `/sitemap.xml` lists every page (`hosting/public/robots.txt` points to it and keeps crawlers out of `/catalog/` and `/newsletter/`). All of it but a joke's own page is built from the catalog file, held in memory for 5 minutes, so it costs no read per joke and a joke added today is listed from tomorrow. An unknown address is a real 404; an unknown `/j/` ID still shows Home. The site's own pages send App Store installs as `ct=website`, joke pages stay `share_card`. Any address that isn't a file in `hosting/public` goes to `jokePage` (the last, catch-all rewrite in `firebase.json`), so an unknown one gets the site's own 404 page. `node functions/site.js --serve 8788 --live` runs the site on this machine from the published catalog (without `--live`, made-up jokes). Deployed 2026-12-10 (`firebase deploy --only functions:jokePage`, then hosting). Until the `newsletter` function is deployed, a hosting deploy is refused because `firebase.json` routes `/newsletter` to it: deploy hosting from a copy of `firebase.json` without those two rewrites (`--config <copy>`) |
| A joke link previews as a card (`functions/share-card.js`) | `/card/<jokeId>.png`, 1200 x 630: the setup in big type on the teller's color, the teller in the corner, "Tap for the punchline" where the punchline would be (never the punchline), and `mrfunnyjokes.app`. It is the `og:image` of `/j/<id>` and `/joke-of-the-day`; the other pages keep the app icon. Drawn as SVG and turned into a PNG by `@resvg/resvg-js`, about 20 ms a card, kept a day at the CDN. The type is Nunito Black and ExtraBold (`functions/fonts/`, Open Font License, Latin subset from `@fontsource/nunito` converted from WOFF to TrueType; resvg drew the variable font at its lightest weight, so static files are needed). `functions/faces/` holds copies of the photos in `hosting/public/img`, because a deployed function has only its own folder: copy a photo there again when it changes. `node functions/share-card.js mr_potty "<setup>\n\n<punchline>" out.png` writes one to look at. Deployed 2026-12-10 |
| The website looks like the app, in a soft cream (`STYLE`, `jokeCard`, `bigJoke` in `functions/joke-page.js`) | A cream page with white cards, light and dark; a teller's color is only a light tint on a card and full strength on a punchline (`bright` in `CHARACTERS`, Mr. Funny's yellow a step softer than the app's). The earlier full-yellow pages read as harsh. A joke in a list is the app's feed card: setup, then the teller on the left and the Funny and Not funny counts on the right. A joke that is the main thing on a page (Joke of the Day on Home and its own page, `/j/<id>`) is the app's Joke of the Day card: label, big setup, tap for the punchline, then teller, the two counts and Share. Mr. Funny's card is the yellow of the "Get the app" box (`--soft`, `tintBackground`): a light mix of his yellow could not be told from the cream page. The punchline and the chips keep their space while hidden (`.wait`) and the "Tap for the punchline" button lies over the punchline's space (`.hold`), so the card and the page don't move on the tap. Counts are for looking: a tap on a face says voting happens in the app. Share opens the share sheet with the joke's link, or copies it. Wide windows get a nav bar and card grids. Deployed 2026-12-10 |
| Every web page is written for search results too (`page`, `breadcrumbs`, `jokeList` in `functions/joke-page.js`; `listPage` in `functions/site.js`) | Each page has its own title and description: a joke's is its setup, type, teller and topics (never the punchline; the link preview keeps the setup alone through `socialTitle` / `socialDescription`); a list's is its count and its top joke, and each `?page=` says its page. Schema.org data: breadcrumbs on every page, the jokes on a list, and the site, organization and app on Home. List pages link every page number, so no joke is many pages deep. A character's `kind` ("Dark Humor Jokes"), a type's and topic's `blurb`, and a topic's `jokes` heading ("Animal Jokes", not "Animals Jokes") are in `CHARACTERS`, `TYPES` and `TOPICS`. The 404 page is `noindex`. Pages use `/img/icon-180.png` and `/img/small/<face>.jpg` (224px, made with `sips -Z`; make them again when a picture changes); the full-size files are for link previews. `mr-funny-jokes.web.app` redirects to `mrfunnyjokes.app`, and a trailing slash redirects to the address without one. Deployed 2026-12-10 |
| The website counts its own visits (`web_stats`, "Counting visits" in `functions/site.js`) | No analytics service and no cookies, so the privacy page stays true (it has an "Our Website" section saying what is counted). Each page posts to `/hit` when it opens, when an App Store link is tapped and when a joke is shared; `web_stats/<date>` (Eastern) holds only totals: `views` by kind of page (home, joke, daily, list, other), `pages` per list page, `sources` for visits from outside the site (google, bing, facebook, x, direct, other and so on), `app_clicks` and `shares` by kind of page (kinds now include `top10`). Every field name comes from a fixed list. One function call and one write per view. `node functions/site.js --stats 14` prints the last 14 days. The collection is closed in `firestore.rules`. Deployed 2026-12-10 (`firebase deploy --only functions:jokePage,firestore:rules`, then hosting) |
| Topic deep link: `mrfunnyjokes://topic/<topicId>` | Switches to Search and sets `searchNavigationPath` to that topic's `JokeDestination`, the same page as tapping it in Browse. Pushed joke pages carry `.id(destination)` so swapping one topic for another at the same depth doesn't keep the old list, and a page opened before the catalog loads fills in when it lands (new jokes are added at the end) |
| App Store rating ask (`ReviewPromptService`) | Asked with `\.requestReview` right after a joke is newly rated Hilarious, once 3 such ratings have been given across launches. Never on the first launch, never while anything is presented (it waits for the sheet to close), once per app version. State is in `UserDefaults` (`reviewPrompt*` keys). iOS may still show nothing, so `review_prompted` counts asks |
| Cloud Functions for aggregation | Replaced local cron scripts |
| Top 10 and the ratings total refresh hourly (`aggregateRankings`, `AllTimeRankingsViewModel`) | The function rebuilds `weekly_rankings/all_time` every hour on the hour (was daily at midnight Eastern). Each run reads every `rating_events` document, so reads are 24 times the daily run's and grow with the collection. The app re-reads the rankings on pull to refresh on Home and when it returns to the foreground more than 10 minutes after the last read; a reload keeps the lists on screen until the new ones arrive, and a failed reload leaves them. Deploy with `firebase deploy --only functions:aggregateRankings`. Deployed 2026-12-01 |
| Weekly email, The Sunday Funnies (`functions/newsletter.js`) | No mailing-list service: subscribers are in Firestore (`newsletter_subscribers`, written only by the functions; an unsubscribe deletes the document) and email goes out over SMTP, so any free sender works (`NEWSLETTER_SMTP_URL` secret; from, reply-to and postal address in `functions/.env`). Sign-up is double opt-in: the app (`NewsletterService`, `NewsletterSignupView`) and `mrfunnyjokes.app/newsletter` post the address, and it is subscribed once the emailed link is tapped, so the app only knows the form was sent (`newsletterSignedUp`). `sendNewsletter` runs daily at 9am Eastern: from Thursday it drafts Sunday's issue into `newsletter_issues/<date>` and emails a preview to the reply-to address; an existing issue is never replaced, so editing that document (subject, intro, `sections[].joke_ids`, `reader_joke`) is the override. Every day it sends the latest issue to subscribers who lack it, 250 a run, so new sign-ups get this week's and a list over the sender's daily cap finishes on the following days. Nothing is sent until `NEWSLETTER_POSTAL_ADDRESS` is set. An issue is two jokes per character, themed by the holiday in season or a weekly topic, no joke repeated within 26 weeks. `node functions/newsletter.js --sample` writes a preview HTML and sends nothing; `--to <address>` also sends that address a test copy. The email is tables and inline styles with no `font:` shorthand, its buttons and pills are colors that read on light and dark (never black or white), and Apple Mail gets real dark colors from the one `<style>` block. Not deployed yet |
| Firestore rules (`firestore.rules`) | The three newsletter collections (`newsletter_subscribers`, `newsletter_issues`, `newsletter_meta`) and `catalog_files` (the catalog file, so nobody can swap in their own) are closed to everyone but the Cloud Functions. Every other collection is still open to read and write, because the app writes ratings and counts directly; that is not yet locked down. Deploy with `firebase deploy --only firestore:rules` (deployed 2026-12-04) |
| Weekly email sign-up (`NewsletterPromoCardView`, `NewsletterSignupView`) | The copy says what it is before it says the name. Home card: "Get our weekly joke email", then "The Sunday Funnies: a few jokes from each of us, every Sunday. Free.", button "Sign up". The form is a full-height sheet on a plain background that opens with the keyboard up: the name, one line ("Our weekly joke email. Free, every Sunday."), one bordered email field, one "Sign up" button, one footnote. Not a `Form`, and never half height: the see-through half sheet was hard to read and the keyboard covered the button. After sending: "Check your email" and one sentence |
| Disabled buttons are neutral, never a faded color | A button that can't be pressed yet is plain grey with grey text (`NewsletterStyle.disabledButton` / `disabledText`, the system's fill and secondary label, so right in light and dark) and turns its color when it can. Fading a colored button with `.opacity` made the yellow Sign up muddy olive in dark mode, which read as an error. Back and Next at the end of a list keep their shape with a fainter fill (6%) and a dimmed arrow (35%), not a faded whole button, which vanished in dark mode. These three are the app's only disabled buttons |
| The weekly email is switched off in the app (`NewsletterService.isAvailable`) | Held back from 1.5 for a later release. While false there is no Home card and no Settings row, so the YouTube card has the promo slot; the form, the service and `functions/newsletter.js` are all kept. To launch: deploy the newsletter functions and hosting, check `mrfunnyjokes.app/newsletter` answers, then set it to true |
| One promo slot on Home (`JokeFeedView`) | The weekly email card (`NewsletterPromoCardView`) shows until it is closed or the sign-up is sent, then the YouTube card until that is closed. Never both. The sign-up sheet hangs off the header, not the card, which disappears on sign-up |
| One joke of the day for everyone (`functions/daily-joke.js`, `pickDailyJoke`) | The app and the widget read `daily_jokes/<date>` (Eastern Time); with no document each install picks its own random joke. The scheduled function keeps today and the next 6 days filled: a random joke with a punchline, in season on that day, not used in the last 365 days. A day that is already set is never replaced, so `scripts/set-daily-joke.js` is the manual override. `node functions/daily-joke.js` previews the picks and writes nothing; `--apply` writes them. Deployed 2026-11-27 (`firebase deploy --only functions:pickDailyJoke`); runs daily at 3am Eastern |
| Client-side category filtering | Firestore query misses non-standard type values. The whole catalog is in memory, so picking a category fetches nothing |
| Whole catalog on the device (`JokeCatalogService`) | Feeds are built from a local copy of every joke, not a "top N by `popularity_score`" query. That query returned the same jokes every launch (the score is 0 on every document). First sync downloads everything; later syncs fetch only documents whose `updated_at` moved; a full re-download runs weekly to drop deleted jokes. Any script that edits a joke must bump `updated_at` or installed apps won't see the edit for up to a week |
| A full download is one file, not a read per joke (`functions/catalog.js`, `JokeCatalogFile`) | `publishJokeCatalog` runs daily at 2am Eastern: it reads every joke and stores the catalog as gzipped JSON in Firestore (`catalog_files/current`, bytes in `chunks/<n>`, 900 KB each; about 55 bytes a joke, so 5,000 jokes is one chunk). `jokeCatalog` serves it at `https://mrfunnyjokes.app/catalog/jokes.json` behind the Hosting CDN (one hour). The first sync and the weekly refresh download that file, then ask Firestore only for jokes whose `updated_at` is after the file's `cursor`, so jokes added since the last rebuild still arrive. The app reads the whole collection instead, as before, when the file is missing, unreadable, over 8 days old, or has under half the jokes already on the device. Each joke in the file has its Firestore fields under their Firestore names, zeros left out. `node functions/catalog.js` previews (reads production, writes nothing), `--apply` writes the file, `--synthetic 5000 --serve 8787` serves made-up jokes locally; a debug build takes `-catalogFileURL <url>`. Deployed 2026-12-04 (`firebase deploy --only functions:publishJokeCatalog,functions:jokeCatalog,hosting,firestore:rules`); `--apply` also rebuilds the file by hand, for example right after a big batch of jokes |
| Lists worked out from the catalog are kept, not redone on every redraw (`JokeViewModel`) | Views read `filteredJokes`, `savedJokes`, the topic counts and the joke of the day several times per redraw, and each was a pass over every joke. They are worked out once and kept until `jokes` changes or the day ends (a season can start). Two groups: lists that hold jokes (`Lists`) are cleared by any change; the ID index, topic counts and search text (`CatalogFacts`) survive a rating or a save, which go through `editJoke(at:)`. Look a joke up with `jokes(withIds:)` or `index(of:)`, never `jokes.first { $0.firestoreId == id }`; read topics from `browsableTopics` / `topicJokeCounts` / `inSeasonTopic`, not `JokeTopic.browsable(in:)` in a view body. Search runs over one prepared lowercase string per joke (`JokeSearch`, `searchJokeIds(matching:)`) |
| Ratings, saves and seen jokes are held in memory (`LocalStorageService`) | Each `UserDefaults` dictionary or array is read once and kept in step with every write (`held…`); reading it back converted the whole thing each time, and a feed asked twice per joke (616 ms to build a 5,000-joke feed, now 12). A feed takes them in one read (`ratingsAndSavedIds()`). Seen jokes are written at most once a second and when the app goes to the background (`saveImpressionsNow`), not once per card. `maxImpressions` is 20,000 and must stay well above the catalog size |
| Fresh-first order, fixed per visit (`JokeFeedOrdering`) | Home and character feeds share one order: unseen jokes, scrolled past but never opened, then opened or rated (the last two least recently seen first). Among the unseen, the tellers take turns (`mixedByTeller`): one joke from each per round, in a new order each round, each teller leading with their jokes added in the last 30 days. Putting every new joke first, regardless of teller, opened a fresh install on 20 to 30 Mr. Love jokes in a row after a batch of pickup lines was added. Computed once at launch, pull-to-refresh, or return after 30+ minutes in the background, never while scrolling, so cards don't move under the reader. Seen/opened/rated jokes drop down on the next visit |
| First launch opens on 30 starter jokes (`StarterJokes.json`) | A new install has no catalog, and waiting for the download kept people on the splash. The starter jokes are real catalog jokes (same document IDs) shipped in the app; the catalog is merged in behind them when it lands, without moving any card already in the feed (`mergeCatalogKeepingOrder`). The in-season shortcut on Home waits for the next fresh feed, since it would push cards down. If the download fails it is tried again when the connection returns or the app is reopened (`downloadCatalogIfMissing`). On a normal connection the whole catalog arrives behind the splash and the starter jokes are never seen |
| Home waits on the network for 1.5s at most (`launchNetworkBudget`) | The splash lifts once what's on the device is shown and the catalog sync and joke of the day have answered or 1.5s have passed, whichever is first. Late answers go in without moving cards: the catalog is merged, the joke of the day replaces a placeholder of the same height |
| Topics live in the Search tab (`JokeTopic`, `TopicBrowseView`) | Browsing by subject is a grid shown on the Search tab until the person types; the Home filter stays joke-type only. A topic is a curated group of one or more tags and appears only once it has 15 jokes, so the list stays short (13 today) and thin topics show up by themselves when the catalog fills them. `wordplay` is not a topic: most jokes carry it. The in-season topic also gets a one-row shortcut on Home |
| One row of chips on the opened joke (`JokeLinksRow`) | On the full screen joke, after the punchline: joke type and up to two topics, each a chip that opens more jokes like it. No teller chip: the teller's picture above the joke opens their page. A chip opens the page in the tab the person is in and closes the full screen joke (the root `\.openJokes` in `MainContentView`). One rule: a capsule is tappable. The page the joke was opened on shows as plain text, or is left out for a topic (`FullScreenJoke.openedFrom`, from `\.currentJokeDestination`); a teller with one joke type (Mr. Love) shows no type chip. Chips look ~30pt tall but have a 44pt tap area. Chips that don't fit move into a native "…" menu, so the row is always one line. Never on cards: a topic there can give the punchline away |
| Joke pages open through `\.openJokes` and `JokeDestination` | Every tab's `NavigationStack` is path-based, registers the pages once with `.jokeDestinations(viewModel:)`, and supplies its own open action, so a character, joke-type or topic page opens in the current tab on top of any page. Pages set `\.currentJokeDestination` so jokes there don't link back to them |
| Search runs on every letter, with no debounce (`SearchView`) | A search is one pass over text already in memory (2 ms at 5,000 jokes). The old 300 ms wait showed "No Results" while typing, because the results on screen were still the last search's |
| Search field pinned with `.navigationBarDrawer(displayMode: .always)` | The browse grid scrolls, and the default drawer hides the field until pulled down |
| `Joke.id` derived from the Firestore ID | Same UUID every time a joke is decoded, so selection and scroll anchors survive a catalog sync |
| Node.js 22 for Cloud Functions | Node.js 20 was retired by Google on 2026-10-30; nothing deploys on it |
| @AppStorage for promo dismissal | Simple persistent state without extra infrastructure |
| Seasonal demotion at filteredJokes level | Applied after all other filters; clean separation of concerns |
| Scoped withAnimation over implicit .animation() | Prevents scroll container animation interference on iOS 18 |
| Home's title shows only at the top (`homeTab`, `filterMenu`, `homeIsScrolled`) | "All Jokes" (or the joke type) is in the bar when the feed is at its top and fades out once it has scrolled 12pt, leaving only the filter button floating at the top right; the feed scrolls up under it to the status bar. The system title stays (for VoiceOver; ours is a `.principal` toolbar item, which takes its place in the bar and can fade. `.toolbar(removing: .title)` removes the principal item too, so it is not used. `JokeFeedView` reports the scroll through its `isScrolled` binding. `softTopScrollEdge()` (iOS 26+) makes the feed fade softly under the status bar instead of sliding under a frosted bar with a line; iOS 18 keeps the standard bar. While scrolled with a joke type picked, the filter button shows its name beside the icon |
| Characters stay put while Home scrolls (`PinnedBehindFeed` in `JokeFeedView`) | The character row holds its place and the cards slide up over it; nothing changes for the first 36pt, until the Joke of the Day card has covered the names; over the next 52pt the faces fade out, shrink 6% and soften, so nothing shows through or between cards. Pulling down past the top moves it with the page. It is a `.visualEffect` reading the scroll geometry (the row's place in the `feed` coordinate space less its place in the scroll view), so scrolling sets no state; the row stays in the feed's header, drawn under everything after it. Past 70pt it stops taking taps (`charactersAreCovered`), or a tap between two cards would open a character. With Reduce Motion it only fades |
| Home keeps its place without a `.scrollPosition` binding (`JokesOnScreen`, `readingAnchorId`, `returnToPlace` in `JokeFeedView`) | That binding pins the list to a joke and pins it again on every new layout, which threw the two-column feed (iPhone Duo open) back to the top whenever a joke was opened. The feed notes which jokes are on screen (`onScrollTargetVisibilityChange`) and remembers the first one when the reader's scroll comes to rest; a width change (fold, unfold, rotation) scrolls back to it, repeated for half a second because the rows above are only estimated at first and one try landed a few jokes off. A touch stops that. Scroll to top goes to the `id` on the whole feed, never to something in the grid's header: far down the feed the header is not built, and `scrollTo` finds nothing |
| YouTube promo as standalone LazyVStack item | Prevents scroll anchor shifts from conditional content in ForEach |
| Every joke opens full screen (`\.openFullScreenJoke`) | Tapping a joke card anywhere (Home, Me, Search, topic and character pages, Top 10) opens `JokeFullScreenView`, swiping through the list it was tapped in (`\.jokePagingList`). One way to read a joke, on every width: no joke sheet, and no side pane on a wide window, where the joke takes the whole screen too. (A list beside a joke pane was built and dropped on 2026-12-01: the joke reads better at full width.) Each card makes that call itself (`JokeCardView`, `RankedJokeCard`; character pages and Me pass their own list); there is no selected-joke state and no list-detail container. The joke sheet, its rating pills and the pane placeholder were deleted. Share from the row sends the image in the style used last; Image opens the picker (`ShareStylePickerView` sets `\.colorScheme` in the environment, not `preferredColorScheme`, which turned the screen under it dark for good). Pressing and holding a card (`.jokeCardMenu`) offers Share, Image, Copy joke and Save, then Copy joke ID (the Firestore document ID, which used to be at the bottom of the joke sheet) |
| `\.isWideLayout` environment value set in `MainContentView` | Sheets can't measure the window they're presented over; the root measures once and every tab, pushed screen and sheet reads it |
| Blank line in `text` marks the punchline | Firestore keeps one `text` field: setup, blank line, punchline. `JokeTextParser` (in `Shared/`, used by app and widget) splits on it; cards, widgets and notifications show `cardText` only. Where to split a one-liner is an editorial call no heuristic gets right, so it lives in the data. Never re-create a joke document to fix its text: saved jokes, ratings and rankings are keyed by document ID |
| Build with the iOS 27 SDK for iPhone Duo | A 26.x-SDK build runs letterboxed at phone size on the inner display |

---

### Rating Words

Readers see **Funny** and **Not funny**, never Hilarious or Horrible: on the Top 10 switch, the Joke of the Day's More menu and VoiceOver labels. Home has one Top 10 card (`AllTimeTopTenCard`), one line like the seasonal card above it and on the same neutral background: the two faces overlapped, "Top 10 jokes", then the total of Funny and Not funny ratings across every joke with the word ("451 ratings", hidden at zero) and a chevron. A bare number or a number per side did not say what it counted, and a bar showing the split told readers nothing they wanted. The whole card opens the Funny list; the switch on that page leads to Not funny. In code and data the old names stay (`RankingType.hilarious` / `.horrible`, `HorribleButton`, the `hilarious` / `horrible` analytics values, `rating_events`); where this file says Hilarious, Horrible or Laugh it means those.

---

## Bug Prevention Patterns

### Value Copy Pitfall (SwiftUI)

**Problem:** `@State` arrays hold value copies, not references. Filtered results become stale.

**Bad:**
```swift
@State var cachedResults: [Joke] = []  // Holds stale copies
```

**Good:**
```swift
@State var cachedResultIds: [String] = []  // Store IDs
var searchResults: [Joke] {  // Lookup fresh data
    cachedResultIds.compactMap { id in
        viewModel.jokes.first { $0.firestoreId == id }
    }
}
```

### Notification Data Pitfall

**Problem:** Notifications between ViewModels need full objects, not just IDs.

**Bad:**
```swift
NotificationCenter.default.post(
    name: .jokeRatingDidChange,
    userInfo: ["jokeId": joke.id, "rating": rating]  // Missing joke object
)
```

**Good:**
```swift
let jokeData = try? JSONEncoder().encode(joke)
NotificationCenter.default.post(
    name: .jokeRatingDidChange,
    userInfo: ["jokeId": joke.id, "rating": rating, "jokeData": jokeData]
)
```

### ForEach Identity Pitfall (ScrollView)

**Problem:** `ForEach(Array(collection.enumerated()))` creates unstable identities — items get new indices when the array changes, causing scroll jumps on iOS 18.

**Bad:**
```swift
ForEach(Array(feedJokes.enumerated()), id: \.offset) { index, joke in
    JokeCardView(joke: joke)
}
```

**Good:**
```swift
ForEach(feedJokes) { joke in  // Uses Identifiable conformance
    JokeCardView(joke: joke)
}
```

### Animation on Scroll Containers Pitfall

**Problem:** `.animation()` modifiers on ScrollView/LazyVStack cause scroll position jumps when state changes (loading, offline status) trigger re-renders.

**Bad:**
```swift
ScrollView {
    LazyVStack {
        ForEach(jokes) { joke in ... }
    }
}
.animation(.default, value: viewModel.isLoadingMore)  // Disrupts scroll position
```

**Good:**
```swift
// In ViewModel — animate at the mutation site
func loadMore() async {
    let results = await fetch()
    withAnimation { self.isLoadingMore = false }  // Scoped animation
}
```

**Rule:** Always use `withAnimation` at the mutation site in the ViewModel. Never put `.animation()` on scroll containers.

### Stretched Grid Card Pitfall

**Problem:** Cards in a `LazyVGrid` row stretch to the tallest card. Pinning a card's bottom row with a flexible frame lets that row steal height from the text above, which then truncates to one line. A `Spacer` avoids that but doubles the `VStack` spacing on every card.

**Good:**
```swift
Text(joke.setup)
    .fixedSize(horizontal: false, vertical: true)  // Text keeps all its lines

metadataRow
    .frame(maxHeight: .infinity, alignment: .bottom)  // Row takes what's left
```

### Cross-ViewModel Communication

Use Combine for notification subscriptions:

```swift
NotificationCenter.default.publisher(for: .jokeRatingDidChange)
    .sink { [weak self] notification in
        self?.handleRatingNotification(notification)
    }
    .store(in: &cancellables)
```

---

## Widget Extension Notes

The widget extension (`JokeOfTheDayWidget`) has special constraints:

- **No Firebase SDK** — Use REST API via `WidgetDataFetcher`
- **App Groups** — Shared storage via `group.com.mrfunnyjokes`
- **Fallback cache** — Main app populates cache for widget offline use
- **Deep links** — `mrfunnyjokes://jotd` opens joke detail sheet

---

## Project Structure

```
MrFunnyJokes/
├── App/                  # Entry point
├── Models/               # Data structures
├── ViewModels/           # @MainActor ObservableObject classes
├── Views/                # SwiftUI views
├── Services/             # Firebase, storage, network
├── Utilities/            # Helpers (HapticManager, SeasonalHelper, etc.)
├── Shared/               # Code shared with widget
└── JokeOfTheDayWidget/   # Widget extension
```

---

## Skills

### `/add-jokes`
Process and batch-insert jokes to Firestore. Handles categorization, duplicate checking, and Firebase schema compliance. Trigger with "add these jokes" or `/add-jokes`.

### `/CodeStory`
Generate social media content from coding session activity. Trigger with "CodeStory" or `/CodeStory`.

---

## Session Tracking

While working on this project, log notable moments to `.social-draft-{username}.md`:
- Technical wins and clever solutions
- Progress milestones
- Lessons learned and debugging adventures
- Interesting decisions and tradeoffs

Say "CodeStory" to generate social media drafts from your session notes.

---

## Quick Reference

### Valid Characters
`mr_funny`, `mr_potty`, `mr_bad`, `mr_love`, `mr_sad`

### Valid Joke Types
`dad_joke`, `knock_knock`, `pickup_line`

### Valid Tags
`animals`, `food`, `work`, `school`, `sports`, `music`, `technology`, `science`, `health`, `weather`, `nature`, `holidays`, `halloween`, `thanksgiving`, `christmas`, `family`, `travel`, `romantic`, `movies`, `wordplay`, `religious`

Tags decide which topic a joke shows under in the Search tab (see `JokeTopic.all`). A joke tagged only `wordplay` appears under no topic. `scripts/normalize-tags.js` merges stray tags into these, in place

### Deep Links
URL scheme `mrfunnyjokes://`, handled in `MainContentView.handleDeepLink`:

| Link | Opens |
|------|-------|
| `mrfunnyjokes://jotd` | Home, with the joke of the day full screen (widgets use this) |
| `mrfunnyjokes://joke/<jokeId>` | That joke full screen, the same as a shared link. An unknown ID opens Home |
| `https://mrfunnyjokes.app/j/<jokeId>` | Universal Link in shared jokes. Same as above; logs `share_link_opened` |
| `mrfunnyjokes://home` | Home tab |
| `mrfunnyjokes://me` | Me tab |
| `mrfunnyjokes://search` | Search tab |
| `mrfunnyjokes://topic/<topicId>` | That topic's page on the Search tab, e.g. `topic/christmas`, `topic/thanksgiving`. IDs are `JokeTopic.all` ids. An unknown ID just opens Search |

Test in the simulator: `xcrun simctl openurl booted "mrfunnyjokes://topic/christmas"`. A Universal Link only opens the app once `mrfunnyjokes.app` is serving the association file; until then test the joke page with `mrfunnyjokes://joke/<jokeId>`.

### Sharing Analytics
| Event | Parameters |
|-------|------------|
| `joke_laughed` | `joke_id`, `character`, `surface` (`home_card`, `full_screen`, `feed_card`) |
| `joke_not_funny` | Same parameters. Logged when a joke is newly voted Not funny (`toggleNotFunny` in both view models); taking the vote back logs nothing |
| `share_started` | `joke_id`, `surface` (`home_card`, `full_screen`, `more_menu`, `style_picker`, `joke_sheet`, `card_menu`) |
| `share_completed` | `joke_id`, `style` (`bold`, `light`, `dark`, `big_face`), `format` (`square`, `story`), `destination` (the share sheet's activity type) |
| `share_link_opened` | `joke_id` |
| `newsletter_signup_opened` | `surface` (`home_card`, `settings`) |
| `newsletter_signup_sent` | `surface`. The address is never logged |

### Checking Share Cards
Debug builds write every style and format for a spread of joke shapes (short, long, one-liner, mid-sentence, knock-knock) to the app's `Documents/ShareCards`:

`xcrun simctl launch booted com.mrfunnyjokes.app -renderShareCards`

### Checking Speed at Catalog Size
Debug builds time every pass the app makes over the catalog (feed build, lists, topics, search, storage) and write the results to the app's `Documents/CatalogBenchmark.txt` (`CatalogBenchmark`). Use a throwaway simulator: it first marks hundreds of jokes rated, saved and seen.

`node functions/catalog.js --synthetic 5000 --serve 8787`

`xcrun simctl launch booted com.mrfunnyjokes.app -benchmarkCatalog -catalogFileURL http://localhost:8787/catalog/jokes.json`

### Seasonal Content
- Holiday jokes are identified by tag: `christmas`, `thanksgiving`, `halloween` (only these — not "holidays")
- Feed seasons (`SeasonalHelper`): Christmas Nov 1 - Dec 31, Thanksgiving Nov 1 - Thanksgiving Day, Halloween Oct 1 - Oct 31. Outside its season a holiday joke sinks to the bottom of feeds (`Joke.isOutOfSeason`, applied in `filteredJokes` of both `JokeViewModel` and `CharacterDetailViewModel`) and is left out of the JOTD fallback pool
- Home card and top of the topic grid (`JokeTopic.isInSeason`): Halloween Oct 1 - Oct 31, Thanksgiving Nov 1 - Thanksgiving Day, Christmas from the day after Thanksgiving through Dec 31. The windows don't overlap, so only one holiday is featured at a time. A holiday needs 15 jokes to get a card
- Thanksgiving is computed as the fourth Thursday of November
- Pattern: partition array into in-season + out-of-season, then concatenate

### Joke Text Format
- Stored `text` = setup + blank line + punchline. `scripts/add-jokes.js` takes `setup` and `punchline` and builds it; a joke with no punchline is rejected
- A setup may stop mid-sentence (`"Is it hot in here,"` / `"or is it just you?"`); the app adds the trailing "…" on cards and rejoins the sentence for share/copy
- Knock-knock: setup is three lines (`Knock, knock.` / `Who's there?` / `Name.`), punchline is `Name who?` plus the answer
- Older single-line knock-knocks are still parsed (name-based, so "Honey bee" works)
- `scripts/resplit-jokes.js` changes where existing jokes split, in place (text only, same document IDs)

### Key Files
| File | Purpose |
|------|---------|
| `.planning/PROJECT.md` | Project context and requirements |
| `.planning/STATE.md` | Current milestone and phase status |
| `.planning/codebase/CONVENTIONS.md` | Detailed code patterns |
| `scripts/add-jokes.js` | Joke batch insertion script |
| `scripts/pipeline/` | Bulk joke batches: staging files in `batches/`, a duplicate check against the live catalog, judges' scores, a review page, then `add-jokes.js --file`. Steps are in `scripts/README.md`. Nothing reaches Firestore until a joke is marked approved |
| `functions/site.js` | The mrfunnyjokes.app website: home, Joke of the Day, list pages, sitemap and routing |
| `functions/share-card.js` | The 1200 x 630 picture a joke link shows in link previews |
| `functions/joke-page.js` | One joke's web page, and the page shell, characters, types and topics the site shares |
| `functions/daily-joke.js` | Picks the joke of the day into `daily_jokes` |
| `functions/catalog.js` | Builds and serves the whole catalog as one file (`/catalog/jokes.json`) |
| `functions/newsletter.js` | The weekly email: sign-up, confirm and unsubscribe pages, the issue builder and the sender |
| `hosting/public/.well-known/apple-app-site-association` | Which links open the app (`/j/*`) |
| `Utilities/SeasonalHelper.swift` | Season detection and `Joke.isChristmasJoke` extension |
