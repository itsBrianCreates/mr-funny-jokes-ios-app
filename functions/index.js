/**
 * Cloud Functions for Mr. Funny Jokes - All-Time Rankings Aggregation
 *
 * Aggregates ALL rating_events into an all-time rankings document.
 *
 * Exports:
 * - aggregateRankings: Scheduled function (daily at midnight ET)
 * - triggerAggregation: HTTP endpoint for manual triggering
 * - pickDailyJoke: Scheduled function (daily at 3am ET), fills daily_jokes (see daily-joke.js)
 * - publishJokeCatalog: Scheduled function (daily at 2am ET), writes the whole catalog as one file (see catalog.js)
 * - jokeCatalog: serves that file at mrfunnyjokes.app/catalog/jokes.json
 * - jokePage: the mrfunnyjokes.app website
 * - newsletter: sign-up, confirm and unsubscribe for the weekly email (see newsletter.js)
 * - sendNewsletter: Scheduled function (daily at 9am ET), drafts and sends the weekly email
 *
 * Rating logic:
 * - Ratings 4-5 = "hilarious"
 * - Ratings 1-2 = "horrible"
 * - Rating 3 = neutral (not counted)
 *
 * Output: weekly_rankings/all_time document with top 10 hilarious and horrible jokes
 */

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");

// Initialize at module scope (not inside handler) for better cold start performance
initializeApp();
const db = getFirestore();

// Configuration constants (match existing script)
const RATING_EVENTS_COLLECTION = "rating_events";
const WEEKLY_RANKINGS_COLLECTION = "weekly_rankings";
const TOP_N = 10;

/**
 * Get current ISO week ID in Eastern Time (e.g., "2026-W04")
 * Ported from existing aggregate-weekly-rankings.js
 */
function getCurrentWeekId() {
  const now = new Date();

  // Convert to Eastern Time
  const eastern = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));

  // Get ISO week number
  const startOfYear = new Date(eastern.getFullYear(), 0, 1);
  const days = Math.floor((eastern - startOfYear) / (24 * 60 * 60 * 1000));
  const weekNumber = Math.ceil((days + startOfYear.getDay() + 1) / 7);

  return `${eastern.getFullYear()}-W${String(weekNumber).padStart(2, "0")}`;
}

/**
 * Get week start and end dates for a given week ID
 */
function getWeekDateRange(weekId) {
  const [year, weekPart] = weekId.split("-W");
  const weekNum = parseInt(weekPart, 10);

  // January 4th is always in week 1 of ISO calendar
  const jan4 = new Date(parseInt(year), 0, 4);
  const dayOfWeek = jan4.getDay() || 7; // Sunday = 7

  // Monday of week 1
  const week1Monday = new Date(jan4);
  week1Monday.setDate(jan4.getDate() - dayOfWeek + 1);

  // Monday of target week
  const weekStart = new Date(week1Monday);
  weekStart.setDate(week1Monday.getDate() + (weekNum - 1) * 7);
  weekStart.setHours(0, 0, 0, 0);

  // Sunday of target week (end)
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 6);
  weekEnd.setHours(23, 59, 59, 999);

  return { weekStart, weekEnd };
}

/**
 * Fetch rating events for a week from Firestore
 */
async function fetchRatingEvents(weekId) {
  const snapshot = await db.collection(RATING_EVENTS_COLLECTION)
    .where("week_id", "==", weekId)
    .get();

  return snapshot.docs.map(doc => doc.data());
}

/**
 * Fetch ALL rating events from Firestore (no time window filter)
 */
async function fetchAllRatingEvents() {
  const snapshot = await db.collection(RATING_EVENTS_COLLECTION).get();
  return snapshot.docs.map(doc => doc.data());
}

/**
 * Save all-time rankings to Firestore
 */
async function saveAllTimeRankings(rankings) {
  const document = {
    week_id: "all_time",
    hilarious: rankings.hilarious,
    horrible: rankings.horrible,
    total_hilarious_ratings: rankings.totalHilarious,
    total_horrible_ratings: rankings.totalHorrible,
    computed_at: FieldValue.serverTimestamp()
  };

  await db.collection(WEEKLY_RANKINGS_COLLECTION).doc("all_time").set(document);
}

/**
 * Aggregate ratings into hilarious and horrible counts
 */
function aggregateRatings(events) {
  const hilariousCounts = {}; // joke_id -> count of 4-5 ratings
  const horribleCounts = {};  // joke_id -> count of 1-2 ratings

  let totalHilarious = 0;
  let totalHorrible = 0;

  for (const event of events) {
    const jokeId = event.joke_id;
    const rating = event.rating;

    if (rating >= 4) {
      // Hilarious (4-5)
      hilariousCounts[jokeId] = (hilariousCounts[jokeId] || 0) + 1;
      totalHilarious++;
    } else if (rating <= 2) {
      // Horrible (1-2)
      horribleCounts[jokeId] = (horribleCounts[jokeId] || 0) + 1;
      totalHorrible++;
    }
    // Rating 3 is neutral, not counted
  }

  return { hilariousCounts, horribleCounts, totalHilarious, totalHorrible };
}

/**
 * Sort and rank top N jokes by count
 */
function rankTopN(counts, n = TOP_N) {
  const sorted = Object.entries(counts)
    .map(([jokeId, count]) => ({ jokeId, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, n);

  return sorted.map((entry, index) => ({
    joke_id: entry.jokeId,
    count: entry.count,
    rank: index + 1
  }));
}

/**
 * Save weekly rankings to Firestore
 */
async function saveWeeklyRankings(weekId, rankings) {
  const { weekStart, weekEnd } = getWeekDateRange(weekId);

  const document = {
    week_id: weekId,
    week_start: Timestamp.fromDate(weekStart),
    week_end: Timestamp.fromDate(weekEnd),
    hilarious: rankings.hilarious,
    horrible: rankings.horrible,
    total_hilarious_ratings: rankings.totalHilarious,
    total_horrible_ratings: rankings.totalHorrible,
    computed_at: FieldValue.serverTimestamp()
  };

  await db.collection(WEEKLY_RANKINGS_COLLECTION).doc(weekId).set(document);
}

/**
 * Core aggregation logic - shared by scheduled and HTTP triggers
 * Aggregates ALL rating events into an all-time rankings document
 */
async function runAggregation() {
  logger.info("Processing all-time aggregation");

  const events = await fetchAllRatingEvents();
  logger.info(`Found ${events.length} total rating events`);

  if (events.length === 0) {
    logger.warn("No rating events found");
  }

  const { hilariousCounts, horribleCounts, totalHilarious, totalHorrible } = aggregateRatings(events);
  const hilariousTop10 = rankTopN(hilariousCounts);
  const horribleTop10 = rankTopN(horribleCounts);

  logger.info(`Top ${hilariousTop10.length} hilarious jokes identified`);
  logger.info(`Top ${horribleTop10.length} horrible jokes identified`);

  await saveAllTimeRankings({
    hilarious: hilariousTop10,
    horrible: horribleTop10,
    totalHilarious,
    totalHorrible
  });

  logger.info("Saved all-time rankings to weekly_rankings/all_time");

  return {
    documentId: "all_time",
    eventsProcessed: events.length,
    hilariousTop10Count: hilariousTop10.length,
    horribleTop10Count: horribleTop10.length,
    totalHilariousRatings: totalHilarious,
    totalHorribleRatings: totalHorrible
  };
}

// ============================================
// SCHEDULED FUNCTION: Every hour, on the hour
// ============================================
exports.aggregateRankings = onSchedule({
  // Hourly, so a vote moves the Top 10 within the hour and not the next day.
  // Each run reads every rating event, so this is 24 times the reads of the old
  // daily run: watch it as the collection grows.
  schedule: "0 * * * *",
  timeZone: "America/New_York",    // Eastern Time
  retryCount: 3,                   // Retry on failure
  memory: "256MiB"                 // Sufficient for Firestore queries
}, async (event) => {
  logger.info("Scheduled aggregation started");
  try {
    const result = await runAggregation();
    logger.info("Scheduled aggregation complete", result);
  } catch (error) {
    logger.error("Scheduled aggregation failed", { error: error.message, stack: error.stack });
    throw error; // Re-throw to trigger retry
  }
});

// ============================================
// HTTP FUNCTION: Manual trigger endpoint
// ============================================
exports.triggerAggregation = onRequest(async (req, res) => {
  logger.info("Manual all-time aggregation triggered", {
    method: req.method
  });

  try {
    const result = await runAggregation();
    res.status(200).json({
      success: true,
      message: "All-time aggregation complete",
      result
    });
  } catch (error) {
    logger.error("Manual aggregation failed", { error: error.message });
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// ============================================
// SCHEDULED FUNCTION: Joke of the Day, daily at 3am ET
// Keeps today and the next days filled in daily_jokes, so every reader sees the
// same joke. Days are filled ahead, so the hour it runs at does not matter.
// ============================================
const { ensureDailyJokes } = require("./daily-joke");
exports.pickDailyJoke = onSchedule({
  schedule: "0 3 * * *",
  timeZone: "America/New_York",
  retryCount: 3,
  memory: "256MiB"
}, async () => {
  try {
    const results = await ensureDailyJokes(db);
    logger.info("Daily jokes checked", { results });
  } catch (error) {
    logger.error("Picking the daily joke failed", { error: error.message, stack: error.stack });
    throw error; // Re-throw to trigger retry
  }
});

// ============================================
// The joke catalog as one file (see catalog.js)
// Rebuilt daily at 2am ET; the app downloads it instead of reading every joke.
// Served through the Firebase Hosting rewrite "/catalog/jokes.json".
// ============================================
const { publishCatalog, loadCatalog, createHandler: createCatalogHandler } = require("./catalog");
exports.publishJokeCatalog = onSchedule({
  schedule: "0 2 * * *",
  timeZone: "America/New_York",
  retryCount: 3,
  memory: "512MiB"
}, async () => {
  try {
    const summary = await publishCatalog(db);
    logger.info("Joke catalog file published", summary);
  } catch (error) {
    logger.error("Publishing the joke catalog file failed", { error: error.message, stack: error.stack });
    throw error; // Re-throw to trigger retry
  }
});
exports.jokeCatalog = onRequest({ memory: "256MiB", maxInstances: 10 }, createCatalogHandler(() => loadCatalog(db)));

// ============================================
// HTTP FUNCTION: mrfunnyjokes.app website (see site.js)
// Served through the Firebase Hosting rewrites that name jokePage: home, joke pages,
// the list pages and the sitemap. Everything but a joke's own page is built from the catalog file.
// ============================================
const { createHandler: createJokePageHandler } = require("./site");
exports.jokePage = onRequest({ memory: "256MiB", maxInstances: 10 }, createJokePageHandler(db, () => loadCatalog(db)));

// ============================================
// The Sunday Funnies, the weekly email (see newsletter.js)
//
// Settings, none of them in the code:
//   firebase functions:secrets:set NEWSLETTER_SMTP_URL   smtps://user:password@host:465
//   functions/.env  NEWSLETTER_FROM, NEWSLETTER_REPLY_TO, NEWSLETTER_POSTAL_ADDRESS
// Until the postal address is set, issues are drafted and previewed but not sent.
// ============================================
const { defineSecret, defineString } = require("firebase-functions/params");
const {
  createHandler: createNewsletterHandler, createSmtpMailer, runNewsletter,
} = require("./newsletter");

const NEWSLETTER_SMTP_URL = defineSecret("NEWSLETTER_SMTP_URL");
const NEWSLETTER_FROM = defineString("NEWSLETTER_FROM", { default: "Mr. Funny <jokes@mrfunnyjokes.app>" });
// Replies (readers' jokes) and the Thursday preview go here
const NEWSLETTER_REPLY_TO = defineString("NEWSLETTER_REPLY_TO", { default: "mrlearnfunnyjokes@gmail.com" });
const NEWSLETTER_POSTAL_ADDRESS = defineString("NEWSLETTER_POSTAL_ADDRESS", { default: "" });

const newsletterMailer = createSmtpMailer(() => ({
  smtpUrl: NEWSLETTER_SMTP_URL.value(),
  from: NEWSLETTER_FROM.value(),
  replyTo: NEWSLETTER_REPLY_TO.value(),
}));

// Served through Firebase Hosting rewrites ("/newsletter" and "/newsletter/**")
exports.newsletter = onRequest(
  { memory: "256MiB", maxInstances: 5, secrets: [NEWSLETTER_SMTP_URL] },
  createNewsletterHandler(db, newsletterMailer)
);

// Every morning: Sunday is the send, the other days pick up new subscribers and
// anyone over one day's sending limit. No retry: a run that stopped half way is
// finished by the next morning's, and nobody is sent an issue twice.
exports.sendNewsletter = onSchedule({
  schedule: "0 9 * * *",
  timeZone: "America/New_York",
  retryCount: 0,
  memory: "256MiB",
  timeoutSeconds: 540,
  secrets: [NEWSLETTER_SMTP_URL]
}, async () => {
  try {
    const result = await runNewsletter(db, newsletterMailer, {
      ownerEmail: NEWSLETTER_REPLY_TO.value(),
      postalAddress: NEWSLETTER_POSTAL_ADDRESS.value(),
    });
    logger.info("Newsletter run", result);
  } catch (error) {
    logger.error("Newsletter run failed", { error: error.message, stack: error.stack });
    throw error;
  }
});
