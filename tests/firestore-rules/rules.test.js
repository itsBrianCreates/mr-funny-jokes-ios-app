// Checks firestore.rules against the Firestore emulator.
// Run with `npm test` in this folder (starts the emulator; needs Java).
//
// "The app" below is an anonymous client: nobody signs in, so the rules see
// the app, the widget and a stranger with the project ID as the same caller.

const { test, before, beforeEach, after } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require("@firebase/rules-unit-testing");
const {
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  collection,
  query,
  where,
  limit,
  documentId,
  increment,
  serverTimestamp,
  runTransaction,
  writeBatch,
  Timestamp,
} = require("firebase/firestore");

const JOKE = "0CDqve8AUmDb0VbXWwdQ";
const DEVICE = "03526015-FBA1-4A57-B178-0B3957DD6FF1";
const WEEK = "2026-W49";
const EVENT_ID = `${DEVICE}_${JOKE}_${WEEK}`;

let env;
let db;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-mr-funny-jokes",
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8"),
    },
  });
});

beforeEach(async () => {
  await env.clearFirestore();
  // Seeded the way the scripts and Cloud Functions do: past the rules
  await env.withSecurityRulesDisabled(async (context) => {
    const admin = context.firestore();
    await setDoc(doc(admin, "jokes", JOKE), {
      text: "I stayed up all night wondering where the sun went.\n\nThen it dawned on me.",
      character: "mr_funny",
      type: "dad_joke",
      tags: ["science"],
      sfw: true,
      source: "classic",
      popularity_score: 0,
      likes: 1,
      dislikes: 1,
      rating_count: 4,
      rating_sum: 11,
      rating_avg: 2.75,
      created_at: Timestamp.fromDate(new Date("2025-12-03T05:15:41Z")),
      updated_at: Timestamp.fromDate(new Date("2026-11-12T17:10:13Z")),
    });
    // An older joke with no counters at all
    await setDoc(doc(admin, "jokes", "bare"), {
      text: "Setup.\n\nPunchline.",
      character: "mr_bad",
      type: "dad_joke",
    });
    await setDoc(doc(admin, "daily_jokes", "2026-12-01"), { joke_id: JOKE });
    await setDoc(doc(admin, "weekly_rankings", "all_time"), { week_id: "all_time", hilarious: [], horrible: [] });
    await setDoc(doc(admin, "weekly_rankings", "2026-W48"), { week_id: "2026-W48" });
    await setDoc(doc(admin, "characters", "mr_funny"), { name: "Mr. Funny" });
    await setDoc(doc(admin, "newsletter_subscribers", "a"), { email: "someone@example.com" });
    await setDoc(doc(admin, "newsletter_issues", "2026-11-29"), { subject: "The Sunday Funnies" });
    await setDoc(doc(admin, "newsletter_meta", "state"), { last_sent: "2026-11-29" });
    await setDoc(doc(admin, "rating_events", "existing"), { joke_id: JOKE, rating: 5 });
  });
  db = env.unauthenticatedContext().firestore();
});

after(async () => {
  await env.cleanup();
});

const joke = () => doc(db, "jokes", JOKE);
const event = (overrides = {}) => ({
  joke_id: JOKE,
  rating: 5,
  device_id: DEVICE,
  week_id: WEEK,
  timestamp: serverTimestamp(),
  ...overrides,
});

// ---------------------------------------------------------------------------
// What the app and the widget do: all of it must keep working
// ---------------------------------------------------------------------------

test("app reads: one joke, the catalog, queries, joke of the day, rankings, characters", async () => {
  await assertSucceeds(getDoc(joke()));
  await assertSucceeds(getDocs(collection(db, "jokes")));
  await assertSucceeds(getDocs(query(collection(db, "jokes"), where("updated_at", ">", Timestamp.fromMillis(0)))));
  await assertSucceeds(getDocs(query(collection(db, "jokes"), where("character", "==", "mr_funny"), limit(10))));
  await assertSucceeds(getDocs(query(collection(db, "jokes"), where(documentId(), "in", [JOKE, "bare"]))));
  await assertSucceeds(getDoc(doc(db, "daily_jokes", "2026-12-01")));
  await assertSucceeds(getDoc(doc(db, "weekly_rankings", "all_time")));
  await assertSucceeds(getDoc(doc(db, "weekly_rankings", "2026-W48"))); // versions before the all-time list
  await assertSucceeds(getDocs(collection(db, "characters")));
});

test("Funny: likes up by one, and back down when the vote is taken back", async () => {
  await assertSucceeds(updateDoc(joke(), { likes: increment(1) }));
  await assertSucceeds(updateDoc(joke(), { likes: increment(-1) }));
});

test("Not funny: dislikes up by one, and back down", async () => {
  await assertSucceeds(updateDoc(joke(), { dislikes: increment(1) }));
  await assertSucceeds(updateDoc(joke(), { dislikes: increment(-1) }));
});

test("switching a vote: likes down and dislikes up, as two writes or as one", async () => {
  await assertSucceeds(updateDoc(joke(), { likes: increment(-1) }));
  await assertSucceeds(updateDoc(joke(), { dislikes: increment(1) }));
  await assertSucceeds(updateDoc(joke(), { likes: increment(1), dislikes: increment(-1) }));
  // Queued while offline, the two writes go up in one commit
  const batch = writeBatch(db);
  batch.update(joke(), { likes: increment(-1) });
  batch.update(joke(), { dislikes: increment(1) });
  await assertSucceeds(batch.commit());
});

test("share: shares up by one, also on a joke that has no counters yet", async () => {
  await assertSucceeds(updateDoc(joke(), { shares: increment(1) }));
  await assertSucceeds(updateDoc(doc(db, "jokes", "bare"), { shares: increment(1) }));
  await assertSucceeds(updateDoc(doc(db, "jokes", "bare"), { likes: increment(1) }));
});

test("rating: the app's transaction adds one rating and recomputes the average", async () => {
  for (const rating of [5, 1, 3]) {
    await assertSucceeds(
      runTransaction(db, async (transaction) => {
        const data = (await transaction.get(joke())).data();
        const count = data.rating_count + 1;
        const sum = data.rating_sum + rating;
        transaction.update(joke(), { rating_count: count, rating_sum: sum, rating_avg: sum / count });
      })
    );
  }
});

test("rating event: created, then rewritten when the rating changes that week", async () => {
  const ref = doc(db, "rating_events", EVENT_ID);
  await assertSucceeds(setDoc(ref, event(), { merge: true }));
  await assertSucceeds(setDoc(ref, event({ rating: 1 }), { merge: true }));
});

test("widget: reads the joke of the day and its joke over REST with no sign-in", async () => {
  const { host, port } = env.emulators.firestore;
  const base = `http://${host}:${port}/v1/projects/demo-mr-funny-jokes/databases/(default)/documents`;
  assert200(await fetch(`${base}/daily_jokes/2026-12-01`));
  assert200(await fetch(`${base}/jokes/${JOKE}`));
  const closed = await fetch(`${base}/newsletter_subscribers/a`);
  if (closed.status !== 403) throw new Error(`newsletter_subscribers over REST: ${closed.status}`);
});

function assert200(response) {
  if (response.status !== 200) throw new Error(`${response.url}: ${response.status}`);
}

// ---------------------------------------------------------------------------
// What nobody outside may do
// ---------------------------------------------------------------------------

test("jokes cannot be deleted, created or replaced", async () => {
  await assertFails(deleteDoc(joke()));
  await assertFails(setDoc(doc(db, "jokes", "new"), { text: "Spam", character: "mr_funny", type: "dad_joke" }));
  await assertFails(addDoc(collection(db, "jokes"), { text: "Spam" }));
  await assertFails(setDoc(joke(), { text: "Replaced" }));
});

test("a joke's words and details cannot be edited", async () => {
  await assertFails(updateDoc(joke(), { text: "Something rude" }));
  await assertFails(updateDoc(joke(), { character: "mr_bad" }));
  await assertFails(updateDoc(joke(), { tags: ["christmas"] }));
  await assertFails(updateDoc(joke(), { type: "pickup_line" }));
  await assertFails(updateDoc(joke(), { sfw: false }));
  await assertFails(updateDoc(joke(), { updated_at: serverTimestamp() }));
  await assertFails(updateDoc(joke(), { popularity_score: 999 }));
  await assertFails(updateDoc(joke(), { new_field: "x" }));
  await assertFails(updateDoc(joke(), { text: deleteField() }));
  // Not even smuggled in beside an allowed count change
  await assertFails(updateDoc(joke(), { likes: increment(1), text: "Something rude" }));
});

test("counts cannot jump, be set outright, go below zero or change type", async () => {
  await assertFails(updateDoc(joke(), { likes: increment(2) }));
  await assertFails(updateDoc(joke(), { likes: increment(1000000) }));
  await assertFails(updateDoc(joke(), { likes: 500 }));
  await assertFails(updateDoc(joke(), { dislikes: increment(-2) }));
  await assertFails(updateDoc(joke(), { shares: increment(5) }));
  await assertFails(updateDoc(joke(), { shares: increment(-1) }));
  await assertFails(updateDoc(joke(), { likes: "lots" }));
  await assertFails(updateDoc(joke(), { likes: 1.5 }));
  await assertFails(updateDoc(joke(), { likes: deleteField() }));
  await assertFails(updateDoc(doc(db, "jokes", "bare"), { likes: increment(-1) }));
  await assertFails(updateDoc(doc(db, "jokes", "bare"), { dislikes: increment(-1) }));
});

test("ratings cannot be rigged: wrong average, big sum, or count wound back", async () => {
  await assertFails(updateDoc(joke(), { rating_avg: 5 }));
  await assertFails(updateDoc(joke(), { rating_count: 5, rating_sum: 16, rating_avg: 5 }));
  await assertFails(updateDoc(joke(), { rating_count: 5, rating_sum: 111, rating_avg: 22.2 }));
  await assertFails(updateDoc(joke(), { rating_count: 5, rating_sum: 11, rating_avg: 2.2 }));
  await assertFails(updateDoc(joke(), { rating_count: 105, rating_sum: 516, rating_avg: 516 / 105 }));
  await assertFails(updateDoc(joke(), { rating_count: 3, rating_sum: 6, rating_avg: 2 }));
  await assertFails(updateDoc(joke(), { rating_count: 0, rating_sum: 0, rating_avg: 0 }));
  await assertFails(updateDoc(joke(), { rating_count: increment(1) }));
});

test("rating events cannot be read, listed or deleted", async () => {
  await assertFails(getDoc(doc(db, "rating_events", "existing")));
  await assertFails(getDocs(collection(db, "rating_events")));
  await assertFails(deleteDoc(doc(db, "rating_events", "existing")));
});

test("rating events with the wrong shape are refused", async () => {
  const ref = doc(db, "rating_events", EVENT_ID);
  await assertFails(setDoc(ref, event({ rating: 6 })));
  await assertFails(setDoc(ref, event({ rating: 0 })));
  await assertFails(setDoc(ref, event({ rating: "5" })));
  await assertFails(setDoc(ref, event({ rating: 4.5 })));
  await assertFails(setDoc(ref, event({ extra: "junk" })));
  await assertFails(setDoc(ref, event({ timestamp: Timestamp.fromDate(new Date("2020-01-01")) })));
  await assertFails(setDoc(ref, event({ device_id: "not-a-device-id" })));
  await assertFails(setDoc(ref, event({ week_id: "whenever" })));
  await assertFails(setDoc(ref, { joke_id: JOKE, rating: 5 }));
  // The document's name must be the device, joke and week inside it
  await assertFails(setDoc(doc(db, "rating_events", "anything"), event()));
  await assertFails(addDoc(collection(db, "rating_events"), event()));
  // The joke must exist
  const ghost = `${DEVICE}_nosuchjoke_${WEEK}`;
  await assertFails(setDoc(doc(db, "rating_events", ghost), event({ joke_id: "nosuchjoke" })));
  // An old event cannot be overwritten with junk either
  await assertFails(updateDoc(doc(db, "rating_events", "existing"), { rating: 1 }));
});

test("joke of the day, rankings and characters are read-only", async () => {
  await assertFails(setDoc(doc(db, "daily_jokes", "2026-12-02"), { joke_id: JOKE }));
  await assertFails(updateDoc(doc(db, "daily_jokes", "2026-12-01"), { joke_id: "bare" }));
  await assertFails(deleteDoc(doc(db, "daily_jokes", "2026-12-01")));
  await assertFails(setDoc(doc(db, "weekly_rankings", "all_time"), { hilarious: [] }));
  await assertFails(deleteDoc(doc(db, "weekly_rankings", "all_time")));
  await assertFails(updateDoc(doc(db, "characters", "mr_funny"), { name: "x" }));
  await assertFails(deleteDoc(doc(db, "characters", "mr_funny")));
});

test("the newsletter collections stay fully closed", async () => {
  for (const [name, id] of [
    ["newsletter_subscribers", "a"],
    ["newsletter_issues", "2026-11-29"],
    ["newsletter_meta", "state"],
  ]) {
    await assertFails(getDoc(doc(db, name, id)));
    await assertFails(getDocs(collection(db, name)));
    await assertFails(setDoc(doc(db, name, "new"), { email: "x@example.com" }));
    await assertFails(updateDoc(doc(db, name, id), { email: "x@example.com" }));
    await assertFails(deleteDoc(doc(db, name, id)));
  }
  await assertFails(getDoc(doc(db, "newsletter_subscribers", "a", "nested", "b")));
});

test("anything else is closed: new collections, subcollections", async () => {
  await assertFails(setDoc(doc(db, "anything", "x"), { a: 1 }));
  await assertFails(getDoc(doc(db, "anything", "x")));
  await assertFails(getDocs(collection(db, "videos")));
  await assertFails(setDoc(doc(db, "jokes", JOKE, "comments", "x"), { a: 1 }));
  await assertFails(getDoc(doc(db, "jokes", JOKE, "comments", "x")));
});
