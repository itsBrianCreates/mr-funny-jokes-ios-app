/**
 * The Sunday Funnies: the weekly email.
 *
 * Sign-up (the app and mrfunnyjokes.app/newsletter both post here):
 *   POST /newsletter/subscribe    { email, source }  -> sends a "confirm" email
 *   GET  /newsletter/confirm      link in that email -> the address is now subscribed
 *   GET  /newsletter/unsubscribe  link in every issue -> page with one button
 *   POST /newsletter/unsubscribe  that button, and mail apps' one-click unsubscribe
 *   GET  /newsletter              the sign-up page
 *
 * Firestore (written only by these functions, never by the app):
 *   newsletter_subscribers/<hash of the address>  { email, status: pending|active, token, source, last_issue }
 *     An unsubscribe deletes the document, so no address is kept.
 *   newsletter_issues/<YYYY-MM-DD of the Sunday>   { subject, intro, theme, sections, favorite_id, reader_joke }
 *     Drafted three days ahead and never replaced once it exists, so an edit made in
 *     the Firestore console (subject, intro, joke IDs, a reader's joke) is what goes out.
 *
 * `runNewsletter` runs every morning:
 *   - Thursday to Sunday: drafts the coming Sunday's issue if there is none and emails
 *     a preview to the owner.
 *   - Every day: sends the latest issue to subscribers who don't have it yet, up to the
 *     daily limit. Sunday is the send; other days pick up people who joined since, and
 *     whatever was left over if the list is bigger than one day's limit.
 *
 * An issue is two jokes from each character. Each has a punchline, is in season, and
 * was not in an issue in the last 26 weeks. A week has a theme (the holiday in season,
 * otherwise a topic that changes weekly): each character's first joke comes from it
 * when they have one.
 *
 * Preview an issue as HTML without sending or writing anything:
 *   node functions/newsletter.js                 next Sunday, from production jokes
 *   node functions/newsletter.js --sample        from the starter jokes in the app (no Firebase needed)
 *   node functions/newsletter.js --date 2026-12-20 --out issue.html
 */

const crypto = require("crypto");
const {
  easternDateString, addDays, daysBetween, hasPunchline, isOutOfSeason, thanksgivingDay,
} = require("./daily-joke");
const { splitJoke, page, brand, escapeHtml, appStoreUrl, CHARACTERS, SITE } = require("./joke-page");

const NAME = "The Sunday Funnies";
const SUBSCRIBERS_COLLECTION = "newsletter_subscribers";
const ISSUES_COLLECTION = "newsletter_issues";
const META_COLLECTION = "newsletter_meta";
const JOKES_COLLECTION = "jokes";

/** 0 = Sunday. Issues are named by this day's date. */
const SEND_WEEKDAY = 0;
/** The issue is drafted, and the preview sent, this many days before it goes out */
const DRAFT_DAYS_AHEAD = 3;
const JOKES_PER_CHARACTER = 2;
/** A joke is not in two issues within this many days */
const NO_REPEAT_DAYS = 182;
/** A theme is used only when this many usable jokes carry its tag */
const MIN_THEME_JOKES = 5;
/** The crowd favorite needs at least this many Funny ratings */
const MIN_FAVORITE_LIKES = 3;
/** Emails sent per run. Free sending plans cap the day (Brevo: 300), and confirmations share it. */
const DEFAULT_DAILY_SEND_LIMIT = 250;
/** Confirmation emails per day, so the sign-up form can't be used to flood inboxes */
const DAILY_CONFIRM_LIMIT = 100;
/** A second sign-up for the same address inside this window sends no second email */
const CONFIRM_RESEND_MS = 10 * 60 * 1000;
const APP_STORE_CAMPAIGN = "newsletter";

const CHARACTER_ORDER = ["mr_funny", "mr_potty", "mr_love", "mr_sad", "mr_bad"];

/** One line under each character's name. A different one each week. */
const VOICE_LINES = {
  mr_funny: [
    "I told these to my kids. They left the room. That's how I know they're good.",
    "Warning: may cause eye-rolling.",
    "Fresh off the dad joke press.",
  ],
  mr_potty: [
    "Best read on the toilet, where they were written.",
    "I held these in all week.",
    "Flush twice. They're that strong.",
  ],
  mr_love: [
    "Use these responsibly. Or don't. Call me.",
    "Never been rejected. Not once. Don't check.",
    "Is it hot in this inbox, or is it just me?",
  ],
  mr_sad: [
    "Nobody asked for these. Nobody ever does.",
    "I wrote these in the rain. On purpose.",
    "Laugh now, cry later. Or both at once.",
  ],
  mr_bad: [
    "I'm not sorry.",
    "These are wrong. You'll laugh anyway.",
    "Not for the easily offended. Which is why you opened it.",
  ],
};

/** Tags that can be a week's theme outside the holidays, in the order they come round */
const WEEKLY_THEMES = [
  "animals", "food", "work", "school", "sports", "music", "technology",
  "science", "health", "weather", "family", "travel", "movies", "nature",
];

const THEME_INTROS = {
  christmas: "Ho ho hold on to your eye-rolls. The whole gang went Christmas shopping for jokes this week.",
  thanksgiving: "Pass the gravy and the groans. This one's stuffed.",
  halloween: "Boo. This week's jokes are scary bad, as ordered.",
};
const DEFAULT_INTRO = "Ten fresh jokes, two from each of us. Read them out loud to someone who can't escape.";

// ---------- Dates ----------

function toUtcDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function weekday(dateString) {
  return toUtcDate(dateString).getUTCDay();
}

/** "November 29" */
function longDate(dateString) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric" })
    .format(toUtcDate(dateString));
}

/** The send day on or after `dateString` */
function upcomingIssueDate(dateString) {
  return addDays(dateString, (SEND_WEEKDAY - weekday(dateString) + 7) % 7);
}

/** The send day on or before `dateString` */
function latestIssueDate(dateString) {
  return addDays(dateString, -((weekday(dateString) - SEND_WEEKDAY + 7) % 7));
}

function weekNumber(dateString) {
  return Math.floor(daysBetween("2026-01-04", dateString) / 7);
}

// ---------- Composing an issue ----------

/**
 * The holiday featured on a date. Same windows as the Home card (`JokeTopic.isInSeason`):
 * they don't overlap, so there is one holiday at a time.
 */
function holidayTheme(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  if (month === 10) return "halloween";
  if (month === 11) return day <= thanksgivingDay(year) ? "thanksgiving" : "christmas";
  if (month === 12) return "christmas";
  return null;
}

/** The same picks every time for the same date, so a preview is what gets drafted */
function seededRandom(seed) {
  let state = crypto.createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function takeRandom(pool, random) {
  if (pool.length === 0) return null;
  return pool.splice(Math.floor(random() * pool.length), 1)[0];
}

function titleCase(tag) {
  return tag.charAt(0).toUpperCase() + tag.slice(1);
}

/**
 * Builds one issue.
 * @param {Array<{id, text, character, type, tags, likes, sfw}>} jokes the whole catalog
 * @param {string} date the Sunday it goes out
 * @param {Set<string>} recentlyUsed joke IDs in issues of the last 26 weeks
 */
function composeIssue(jokes, date, recentlyUsed = new Set()) {
  const random = seededRandom(`sunday-funnies-${date}`);
  const usable = jokes.filter((joke) =>
    CHARACTERS[joke.character] && joke.sfw !== false &&
    hasPunchline(joke.text) && !isOutOfSeason(joke.tags, date));
  const tagged = (tag) => usable.filter((joke) => (joke.tags || []).includes(tag));

  let theme = holidayTheme(date);
  if (!theme || tagged(theme).length < MIN_THEME_JOKES) {
    const rotation = WEEKLY_THEMES[((weekNumber(date) % WEEKLY_THEMES.length) + WEEKLY_THEMES.length) % WEEKLY_THEMES.length];
    theme = tagged(rotation).length >= MIN_THEME_JOKES ? rotation : null;
  }

  const chosen = new Set();
  const sections = [];
  for (const character of CHARACTER_ORDER) {
    const all = usable.filter((joke) => joke.character === character);
    let pool = all.filter((joke) => !recentlyUsed.has(joke.id));
    // A character with a short list repeats sooner rather than going missing
    if (pool.length < JOKES_PER_CHARACTER) pool = all;
    const picks = [];
    if (theme) {
      const themed = pool.filter((joke) => (joke.tags || []).includes(theme));
      const pick = takeRandom(themed, random);
      if (pick) {
        picks.push(pick);
        pool = pool.filter((joke) => joke.id !== pick.id);
      }
    }
    while (picks.length < JOKES_PER_CHARACTER && pool.length > 0) picks.push(takeRandom(pool, random));
    if (picks.length === 0) continue;
    picks.forEach((joke) => chosen.add(joke.id));
    sections.push({ character, joke_ids: picks.map((joke) => joke.id) });
  }

  // The joke with the most Funny ratings that hasn't been in an issue lately
  const favorite = usable
    .filter((joke) => !chosen.has(joke.id) && !recentlyUsed.has(joke.id) && (joke.likes || 0) >= MIN_FAVORITE_LIKES)
    .sort((a, b) => (b.likes || 0) - (a.likes || 0) || (a.id < b.id ? -1 : 1))[0];

  const themeName = theme ? titleCase(theme) : null;
  return {
    date,
    theme,
    subject: themeName ? `${NAME}: the ${themeName} one` : `${NAME}: this week's jokes`,
    intro: theme
      ? THEME_INTROS[theme] || `This week the gang couldn't stop talking about ${theme}. Here's what they came up with.`
      : DEFAULT_INTRO,
    sections,
    favorite_id: favorite ? favorite.id : null,
  };
}

function issueJokeIds(issue) {
  const ids = (issue.sections || []).flatMap((section) => section.joke_ids || []);
  if (issue.favorite_id) ids.push(issue.favorite_id);
  return ids;
}

// ---------- The email ----------

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function jokeHtml(id, joke, theme) {
  const { setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const lines = (parts) => parts.map(escapeHtml).join("<br>");
  return `<tr><td style="padding:14px 28px 6px">
<div style="font:700 19px/1.3 ${FONT};color:#1c1c1e">${lines(setupLines)}</div>
<div style="margin-top:10px"><span style="display:inline-block;padding:9px 14px;border-radius:14px;background:${theme.bg};color:${theme.ink};font:800 17px/1.3 ${FONT}">${lines(punchlineLines)}</span></div>
<div style="margin-top:8px;font:600 13px/1.3 ${FONT}"><a href="${SITE}/j/${encodeURIComponent(id)}" style="color:#6e6e73">Send this one to someone &rarr;</a></div>
</td></tr>`;
}

function jokeText(joke) {
  const { setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  return `${setupLines.join("\n")}\n  ${punchlineLines.join("\n  ")}`;
}

function sectionHeaderHtml(title, line, image) {
  return `<tr><td style="padding:26px 28px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
${image ? `<td style="padding-right:12px" valign="middle"><img src="${SITE}/img/${image}" width="44" height="44" alt="" style="display:block;border-radius:22px"></td>` : ""}
<td valign="middle"><div style="font:800 17px/1.2 ${FONT};color:#1c1c1e">${escapeHtml(title)}</div>
${line ? `<div style="font:500 14px/1.35 ${FONT};color:#6e6e73">${escapeHtml(line)}</div>` : ""}</td>
</tr></table></td></tr>`;
}

/**
 * @param issue a `newsletter_issues` document
 * @param {Map<string, object>} jokesById the jokes it names; one that is missing is skipped
 * @param {{unsubscribeUrl: string, postalAddress: string, note?: string}} options
 *   `note` is shown above the issue (the owner's preview uses it)
 * @returns {{subject, html, text}}
 */
function renderIssue(issue, jokesById, { unsubscribeUrl, postalAddress, note }) {
  const week = weekNumber(issue.date);
  const html = [];
  const text = [];
  let firstSetup = "";

  for (const section of issue.sections || []) {
    const theme = CHARACTERS[section.character];
    const found = (section.joke_ids || []).filter((id) => jokesById.has(id));
    if (!theme || found.length === 0) continue;
    const voices = VOICE_LINES[section.character] || [""];
    const line = voices[((week % voices.length) + voices.length) % voices.length];
    html.push(sectionHeaderHtml(theme.name, line, theme.image));
    text.push(`\n== ${theme.name} ==\n${line}\n`);
    for (const id of found) {
      const joke = jokesById.get(id);
      if (!firstSetup) firstSetup = splitJoke(joke.text, joke.type).setupLines.join(" ");
      html.push(jokeHtml(id, joke, theme));
      text.push(`${jokeText(joke)}\n`);
    }
  }

  const favorite = issue.favorite_id && jokesById.get(issue.favorite_id);
  if (favorite) {
    const theme = CHARACTERS[favorite.character] || CHARACTERS.mr_funny;
    const line = `Rated Funny by ${favorite.likes} people in the app. Told by ${theme.name}.`;
    html.push(sectionHeaderHtml("The crowd favorite", line, null));
    html.push(jokeHtml(issue.favorite_id, favorite, theme));
    text.push(`\n== The crowd favorite ==\n${line}\n\n${jokeText(favorite)}\n`);
  }

  const reader = issue.reader_joke;
  if (reader && reader.setup && reader.punchline) {
    const by = reader.name ? `Sent in by ${reader.name}.` : "Sent in by a reader.";
    const joke = { text: `${reader.setup}\n\n${reader.punchline}`, type: reader.type };
    const lines = splitJoke(joke.text, joke.type);
    html.push(sectionHeaderHtml("From the readers", `${by} Think you can beat it? Hit reply.`, null));
    html.push(`<tr><td style="padding:14px 28px 6px">
<div style="font:700 19px/1.3 ${FONT};color:#1c1c1e">${lines.setupLines.map(escapeHtml).join("<br>")}</div>
<div style="margin-top:10px"><span style="display:inline-block;padding:9px 14px;border-radius:14px;background:#1c1c1e;color:#ffffff;font:800 17px/1.3 ${FONT}">${lines.punchlineLines.map(escapeHtml).join("<br>")}</span></div>
</td></tr>`);
    text.push(`\n== From the readers ==\n${by}\n\n${jokeText(joke)}\n`);
  }

  const appUrl = appStoreUrl(APP_STORE_CAMPAIGN);
  const signUpUrl = `${SITE}/newsletter`;
  const dateLine = `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday(issue.date)]}, ${longDate(issue.date)}`;

  const document = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(issue.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f1ea">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(firstSetup)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f1ea">
<tr><td align="center" style="padding:20px 12px">
${note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin-bottom:12px"><tr><td style="padding:14px 18px;border-radius:14px;background:#1c1c1e;color:#ffffff;font:500 14px/1.45 ${FONT}">${escapeHtml(note)}</td></tr></table>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:22px;overflow:hidden">
<tr><td style="padding:28px 28px 24px;background:#FDCA01;color:#2A1F00">
<div style="font:700 13px/1.2 ${FONT};letter-spacing:.06em;text-transform:uppercase">${escapeHtml(dateLine)}</div>
<div style="margin-top:6px;font:900 34px/1.05 ${FONT};letter-spacing:-.01em">${escapeHtml(NAME)}</div>
<div style="margin-top:6px;font:600 15px/1.3 ${FONT}">from Mr. Funny and friends</div>
</td></tr>
<tr><td style="padding:22px 28px 0;font:500 17px/1.45 ${FONT};color:#1c1c1e">${escapeHtml(issue.intro || "")}</td></tr>
${html.join("\n")}
<tr><td style="padding:30px 28px 0">
<div style="padding:18px 20px;border-radius:16px;background:#f4f1ea">
<div style="font:800 17px/1.25 ${FONT};color:#1c1c1e">Got a better one?</div>
<div style="margin-top:4px;font:500 15px/1.45 ${FONT};color:#3a3a3c">Hit reply and tell us your joke. The best one gets a spot in next Sunday's issue.</div>
</div></td></tr>
<tr><td align="center" style="padding:24px 28px 8px">
<a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:14px 30px;border-radius:999px;background:#000000;color:#ffffff;font:800 16px/1 ${FONT};text-decoration:none">Get the app for more</a>
</td></tr>
<tr><td align="center" style="padding:6px 28px 28px;font:500 14px/1.45 ${FONT};color:#6e6e73">
Did someone forward you this? <a href="${signUpUrl}" style="color:#1c1c1e;font-weight:700">Get your own copy</a>.
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td align="center" style="padding:18px 20px;font:400 12px/1.6 ${FONT};color:#8a8a8e">
You get this email because you signed up for ${escapeHtml(NAME)} in the Mr. Funny Jokes app or at mrfunnyjokes.app.<br>
<a href="${escapeHtml(unsubscribeUrl)}" style="color:#8a8a8e">Unsubscribe</a> &middot; <a href="${SITE}/privacy" style="color:#8a8a8e">Privacy</a><br>
Mr. Funny Jokes${postalAddress ? ` &middot; ${escapeHtml(postalAddress)}` : ""}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const plain = [
    note ? `${note}\n` : "",
    `${NAME}\n${dateLine}, from Mr. Funny and friends\n`,
    issue.intro || "",
    ...text,
    "\nGot a better one? Hit reply and tell us your joke. The best one gets a spot in next Sunday's issue.",
    `\nGet the app for more: ${appUrl}`,
    `Forwarded this? Get your own copy: ${signUpUrl}`,
    `\nUnsubscribe: ${unsubscribeUrl}`,
    `Mr. Funny Jokes${postalAddress ? `, ${postalAddress}` : ""}`,
  ].filter(Boolean).join("\n");

  return { subject: issue.subject, html: document, text: plain };
}

function confirmationEmail(confirmUrl) {
  const subject = `One tap to get ${NAME}`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f1ea">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f1ea"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:22px;overflow:hidden">
<tr><td style="padding:26px 28px;background:#FDCA01;color:#2A1F00;font:900 28px/1.1 ${FONT}">${escapeHtml(NAME)}</td></tr>
<tr><td style="padding:24px 28px 0;font:500 17px/1.45 ${FONT};color:#1c1c1e">Knock, knock.<br>Who's there?<br>Email.<br>Email who?<br><b>Email you jokes every Sunday, if you tap this button.</b></td></tr>
<tr><td style="padding:22px 28px 0"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:14px 30px;border-radius:999px;background:#000000;color:#ffffff;font:800 16px/1 ${FONT};text-decoration:none">Yes, send me jokes</a></td></tr>
<tr><td style="padding:18px 28px 28px;font:400 13px/1.5 ${FONT};color:#6e6e73">One email a week from Mr. Funny Jokes. If you didn't ask for this, do nothing and you won't hear from us again.</td></tr>
</table></td></tr></table>
</body></html>`;
  const text = `Knock, knock.\nWho's there?\nEmail.\nEmail who?\nEmail you jokes every Sunday, if you open this link:\n\n${confirmUrl}\n\n` +
    "One email a week from Mr. Funny Jokes. If you didn't ask for this, do nothing and you won't hear from us again.";
  return { subject, html, text };
}

// ---------- Subscribers ----------

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[a-z]{2,}$/.test(email);
}

/** Document ID for an address. The address itself is only inside the document. */
function subscriberId(email) {
  return crypto.createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 40);
}

function subscriberUrl(action, id, token) {
  return `${SITE}/newsletter/${action}?s=${id}&t=${token}`;
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  return new Date(value).getTime() || 0;
}

/**
 * Starts a sign-up: stores the address as pending and emails the confirm link.
 * @returns "sent" (also for an address that is already subscribed, so the form
 *   can't be used to find out who is), "invalid" or "busy"
 */
async function subscribe(db, mailer, { email: rawEmail, source, now = new Date() }) {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) return "invalid";

  const id = subscriberId(email);
  const ref = db.collection(SUBSCRIBERS_COLLECTION).doc(id);
  const snapshot = await ref.get();
  const existing = snapshot.exists ? snapshot.data() : null;
  if (existing && existing.status === "active") return "sent";
  if (existing && now.getTime() - toMillis(existing.confirm_sent_at) < CONFIRM_RESEND_MS) return "sent";

  const today = easternDateString(now);
  const counterRef = db.collection(META_COLLECTION).doc("confirmations");
  const counter = await counterRef.get();
  const sentToday = counter.exists && counter.get("date") === today ? counter.get("count") || 0 : 0;
  if (sentToday >= DAILY_CONFIRM_LIMIT) return "busy";
  await counterRef.set({ date: today, count: sentToday + 1 });

  const token = (existing && existing.token) || crypto.randomBytes(16).toString("hex");
  await ref.set({
    email,
    status: "pending",
    token,
    source: String(source || "unknown").slice(0, 40),
    created_at: (existing && existing.created_at) || now,
    confirm_sent_at: now,
  });
  await mailer.send({ to: email, ...confirmationEmail(subscriberUrl("confirm", id, token)) });
  return "sent";
}

async function findSubscriber(db, id, token) {
  if (!/^[a-f0-9]{40}$/.test(String(id)) || !/^[a-f0-9]{32}$/.test(String(token))) return null;
  const ref = db.collection(SUBSCRIBERS_COLLECTION).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.get("token") !== token) return null;
  return { ref, data: snapshot.data() };
}

/** @returns true when the link named a sign-up, which is now (or already was) subscribed */
async function confirm(db, { id, token, now = new Date() }) {
  const subscriber = await findSubscriber(db, id, token);
  if (!subscriber) return false;
  if (subscriber.data.status !== "active") {
    await subscriber.ref.update({ status: "active", confirmed_at: now });
  }
  return true;
}

/** Deletes the subscriber. A link that names nobody counts as done: they are not on the list. */
async function unsubscribe(db, { id, token }) {
  const subscriber = await findSubscriber(db, id, token);
  if (subscriber) await subscriber.ref.delete();
}

// ---------- Drafting and sending ----------

async function loadCatalog(db) {
  const snapshot = await db.collection(JOKES_COLLECTION).select("text", "character", "type", "tags", "likes", "sfw").get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

/**
 * The issue for a Sunday, drafted now if there is none.
 * @returns {{issue: object, created: boolean}}
 */
async function ensureIssue(db, date, { dryRun = false, jokes = null } = {}) {
  const ref = db.collection(ISSUES_COLLECTION).doc(date);
  const existing = await ref.get();
  if (existing.exists) return { issue: existing.data(), created: false };

  const [catalog, issues] = await Promise.all([
    jokes || loadCatalog(db),
    db.collection(ISSUES_COLLECTION).get(),
  ]);
  const recentlyUsed = new Set();
  for (const doc of issues.docs) {
    if (Math.abs(daysBetween(doc.id, date)) <= NO_REPEAT_DAYS) issueJokeIds(doc.data()).forEach((id) => recentlyUsed.add(id));
  }
  const issue = { ...composeIssue(catalog, date, recentlyUsed), status: "draft", sent_count: 0 };
  if (issue.sections.length === 0) return { issue: null, created: false };
  if (!dryRun) {
    try {
      // create() fails if the issue was written in the meantime, so a hand-made one wins
      await ref.create(issue);
    } catch (error) {
      if (error.code !== 6 && error.code !== "already-exists") throw error;
      return { issue: (await ref.get()).data(), created: false };
    }
  }
  return { issue, created: true };
}

async function loadIssueJokes(db, issue) {
  const snapshots = await Promise.all(issueJokeIds(issue).map((id) => db.collection(JOKES_COLLECTION).doc(id).get()));
  return new Map(snapshots.filter((doc) => doc.exists).map((doc) => [doc.id, doc.data()]));
}

/**
 * The daily run: drafts the coming issue, previews it to the owner, and sends the
 * latest issue to subscribers who don't have it.
 * @param mailer `{ send({to, subject, html, text, unsubscribeUrl}) }`
 * @param config `{ ownerEmail, postalAddress, dailyLimit }`
 */
async function runNewsletter(db, mailer, config, { now = new Date() } = {}) {
  const today = easternDateString(now);
  const result = { today, drafted: null, issue: null, sent: 0, failed: 0, remaining: 0, skipped: null };

  const upcoming = upcomingIssueDate(today);
  if (daysBetween(today, upcoming) <= DRAFT_DAYS_AHEAD) {
    const { issue, created } = await ensureIssue(db, upcoming);
    if (created) {
      result.drafted = upcoming;
      if (config.ownerEmail) {
        const active = await db.collection(SUBSCRIBERS_COLLECTION).where("status", "==", "active").get();
        const note = `Preview. This goes out on Sunday, ${longDate(upcoming)} to ${active.size} ` +
          `${active.size === 1 ? "reader" : "readers"}. To change the subject, the intro or a joke, or to add a ` +
          `reader's joke, edit ${ISSUES_COLLECTION}/${upcoming} in the Firestore console before then.`;
        const email = renderIssue(issue, await loadIssueJokes(db, issue), {
          unsubscribeUrl: `${SITE}/newsletter`, postalAddress: config.postalAddress, note,
        });
        await mailer.send({ to: config.ownerEmail, ...email, subject: `[Preview] ${email.subject}` });
      }
    }
  }

  const date = latestIssueDate(today);
  const issueRef = db.collection(ISSUES_COLLECTION).doc(date);
  const issueSnapshot = await issueRef.get();
  if (!issueSnapshot.exists) {
    result.skipped = "no issue yet";
    return result;
  }
  result.issue = date;
  if (!config.postalAddress) {
    // US law (CAN-SPAM) wants a postal address in every issue
    result.skipped = "NEWSLETTER_POSTAL_ADDRESS is not set";
    return result;
  }

  const active = await db.collection(SUBSCRIBERS_COLLECTION).where("status", "==", "active").get();
  const waiting = active.docs.filter((doc) => !(doc.get("last_issue") >= date) && doc.get("email"));
  const limit = config.dailyLimit || DEFAULT_DAILY_SEND_LIMIT;
  const batch = waiting.slice(0, limit);
  if (batch.length > 0) {
    const issue = issueSnapshot.data();
    const jokesById = await loadIssueJokes(db, issue);
    for (const doc of batch) {
      const unsubscribeUrl = subscriberUrl("unsubscribe", doc.id, doc.get("token"));
      try {
        const email = renderIssue(issue, jokesById, { unsubscribeUrl, postalAddress: config.postalAddress });
        await mailer.send({ to: doc.get("email"), ...email, unsubscribeUrl });
        await doc.ref.update({ last_issue: date });
        result.sent += 1;
      } catch (error) {
        result.failed += 1;
        console.error("Newsletter send failed", { subscriber: doc.id, message: error.message });
      }
    }
  }
  result.remaining = waiting.length - result.sent;
  await issueRef.update({
    status: result.remaining > 0 ? "sending" : "sent",
    sent_count: (issueSnapshot.get("sent_count") || 0) + result.sent,
  });
  return result;
}

/**
 * Sends through any SMTP service. `smtpUrl` looks like smtps://user:password@host:465
 * @param getSettings called per email, returns `{ smtpUrl, from, replyTo }`
 */
function createSmtpMailer(getSettings) {
  let transport = null;
  return {
    async send({ to, subject, html, text, unsubscribeUrl }) {
      const { smtpUrl, from, replyTo } = getSettings();
      if (!smtpUrl) throw new Error("NEWSLETTER_SMTP_URL is not set");
      if (!transport) transport = require("nodemailer").createTransport(smtpUrl);
      const headers = unsubscribeUrl
        ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
        : {};
      await transport.sendMail({ from, replyTo, to, subject, html, text, headers });
    },
  };
}

// ---------- Web pages ----------

function webPage({ title, body, cta = true }) {
  return page({
    title: `${title} · Mr. Funny Jokes`,
    description: "A few jokes from Mr. Funny and friends, in your inbox every Sunday. Free.",
    url: `${SITE}/newsletter`,
    image: `${SITE}/img/app-icon.png`,
    theme: CHARACTERS.mr_funny,
    body,
    cta,
  });
}

const FORM_STYLE = `<style>
.field{margin-top:22px;width:100%;font:inherit;font-size:18px;font-weight:700;padding:16px 18px;border-radius:16px;border:0;background:#fff;color:#2A1F00}
.go{margin-top:12px;width:100%;border:0;cursor:pointer;font:inherit;font-size:18px;font-weight:800;padding:17px 20px;border-radius:999px;background:#000;color:#fff}
.trap{position:absolute;left:-9999px}
.note{margin-top:12px;font-size:13px;font-weight:600;opacity:.8}
</style>`;

function signUpPage(message = "") {
  return webPage({
    title: NAME,
    cta: false,
    body: `<div class="content">
${brand()}
${FORM_STYLE}
<h1 style="margin-top:34px">${escapeHtml(NAME)}</h1>
<p class="label" style="margin-top:16px;font-weight:700">A few jokes from Mr. Funny, Mr. Potty, Mr. Love, Mr. Sad and Mr. Bad, in your inbox every Sunday. Free.</p>
${message ? `<p class="label" style="margin-top:16px">${escapeHtml(message)}</p>` : ""}
<form method="post" action="/newsletter/subscribe">
<input class="field" type="email" name="email" placeholder="you@example.com" autocomplete="email" required aria-label="Email address">
<input class="trap" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<input type="hidden" name="source" value="web">
<button class="go" type="submit">Send me jokes</button>
</form>
<p class="note">One email a week. Unsubscribe with one tap.</p>
</div>
<div class="spacer"></div>`,
  });
}

function messagePage(title, heading, message, extra = "") {
  return webPage({
    title,
    body: `<div class="content">
${brand()}
${FORM_STYLE}
<h1 style="margin-top:34px">${escapeHtml(heading)}</h1>
<p class="label" style="margin-top:16px;font-weight:700">${escapeHtml(message)}</p>
${extra}
</div>
<div class="spacer"></div>`,
  });
}

function unsubscribePage(id, token) {
  return messagePage("Unsubscribe", "Leaving so soon?", `Tap the button and ${NAME} stops. No hard feelings. Mr. Sad expected it.`,
    `<form method="post" action="/newsletter/unsubscribe?s=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}">
<button class="go" type="submit">Unsubscribe</button></form>`);
}

/**
 * Express-style handler for /newsletter and /newsletter/*
 * @param mailer `{ send }`, see `createSmtpMailer`
 */
function createHandler(db, mailer) {
  return async (req, res) => {
    const path = req.path.replace(/\/+$/, "");
    const query = req.query || {};
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const wantsJson = /json/.test(req.get("content-type") || "") || /json/.test(req.get("accept") || "");
    res.set("Cache-Control", "no-store");

    try {
      if (path === "/newsletter/subscribe" && req.method === "POST") {
        // The hidden field is only ever filled in by bots: tell them it worked
        const outcome = body.website ? "sent" : await subscribe(db, mailer, { email: body.email, source: body.source });
        if (wantsJson) {
          const status = { sent: 200, invalid: 400, busy: 429 }[outcome];
          res.status(status).json(outcome === "sent" ? { ok: true } : { ok: false, error: outcome });
        } else if (outcome === "sent") {
          res.status(200).send(messagePage("Check your inbox", "Check your inbox.",
            "We sent you an email with one button in it. Tap it and the jokes start on Sunday."));
        } else {
          res.status(outcome === "busy" ? 429 : 400).send(signUpPage(outcome === "busy"
            ? "Too many sign-ups today. Try again tomorrow."
            : "That doesn't look like an email address. Try again?"));
        }
        return;
      }

      if (path === "/newsletter/confirm") {
        const confirmed = await confirm(db, { id: query.s, token: query.t });
        res.status(confirmed ? 200 : 404).send(confirmed
          ? messagePage("You're in", "You're in!", `${NAME} lands in your inbox every Sunday morning. Can't wait that long? The app has thousands more.`)
          : messagePage("Link expired", "That link didn't work.", "It may be old. Sign up again and we'll send a new one.",
            `<a class="go" style="display:block;text-align:center;text-decoration:none" href="/newsletter">Sign up</a>`));
        return;
      }

      if (path === "/newsletter/unsubscribe") {
        if (req.method === "POST") {
          await unsubscribe(db, { id: query.s || body.s, token: query.t || body.t });
          res.status(200).send(messagePage("Unsubscribed", "You're unsubscribed.",
            "No more emails from us, and your address is deleted. The jokes are still in the app if you miss them."));
        } else {
          res.status(200).send(unsubscribePage(String(query.s || ""), String(query.t || "")));
        }
        return;
      }

      res.status(path === "/newsletter" ? 200 : 404).send(signUpPage());
    } catch (error) {
      console.error("Newsletter request failed", { path, message: error.message });
      if (wantsJson) res.status(500).json({ ok: false, error: "failed" });
      else res.status(500).send(signUpPage("Something went wrong on our end. Try again in a minute."));
    }
  };
}

module.exports = {
  createHandler, createSmtpMailer, runNewsletter, ensureIssue, composeIssue, renderIssue,
  subscribe, confirm, unsubscribe, subscriberId, isValidEmail, normalizeEmail,
  holidayTheme, upcomingIssueDate, latestIssueDate, issueJokeIds, confirmationEmail, signUpPage,
  NAME, SUBSCRIBERS_COLLECTION, ISSUES_COLLECTION, DEFAULT_DAILY_SEND_LIMIT,
};

// ---------- Command line: write a preview of an issue to an HTML file ----------

if (require.main === module) {
  const path = require("path");
  const fs = require("fs");
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const date = upcomingIssueDate(option("--date") || easternDateString());
  const out = path.resolve(option("--out") || `sunday-funnies-${date}.html`);

  const write = (issue, jokes) => {
    const jokesById = new Map(jokes.map((joke) => [joke.id, joke]));
    const email = renderIssue(issue, jokesById, {
      unsubscribeUrl: `${SITE}/newsletter/unsubscribe`, postalAddress: "Your postal address goes here",
    });
    fs.writeFileSync(out, email.html);
    console.log(`Subject: ${email.subject}\n`);
    console.log(email.text);
    console.log(`\nWritten to ${out} (nothing was sent or saved)`);
  };

  if (args.includes("--sample")) {
    const file = path.join(__dirname, "..", "MrFunnyJokes", "MrFunnyJokes", "StarterJokes.json");
    const jokes = JSON.parse(fs.readFileSync(file, "utf8")).jokes.map((joke) => ({
      id: joke.firestoreId, text: `${joke.setup}\n\n${joke.punchline}`, character: joke.character,
      tags: joke.tags, likes: joke.likes, type: joke.category === "Knock-Knock Jokes" ? "knock_knock" : undefined,
    }));
    write(composeIssue(jokes, date), jokes);
  } else {
    const { initializeApp, cert } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const keyPath = path.join(__dirname, "..", "scripts", "serviceAccountKey.json");
    if (fs.existsSync(keyPath)) {
      initializeApp({ credential: cert(JSON.parse(fs.readFileSync(keyPath, "utf8"))) });
    } else {
      initializeApp({ projectId: "mr-funny-jokes" });
    }
    const db = getFirestore();
    loadCatalog(db)
      .then(async (jokes) => {
        const { issue } = await ensureIssue(db, date, { dryRun: true, jokes });
        if (!issue) throw new Error("No usable jokes for an issue");
        write(issue, jokes);
        process.exit(0);
      })
      .catch((error) => {
        console.error(error);
        process.exit(1);
      });
  }
}
