/**
 * The mrfunnyjokes.app website: every page but the newsletter's.
 *
 *   /                    home: today's joke, the top of the Top 10, the characters, joke types, topics
 *   /joke-of-the-day     today's joke, the same one the app and the widget show
 *   /top-10              the ten jokes rated Funny most, as in the app; /top-10/not-funny is the other list
 *   /dad-jokes, /knock-knock-jokes, /pickup-lines      a joke type
 *   /mr-funny, /mr-potty, /mr-bad, /mr-love, /mr-sad   a character
 *   /jokes/<topic>       a topic, e.g. /jokes/christmas (the app's Search tab topics)
 *   /j/<jokeId>          one joke (joke-page.js)
 *   /sitemap.xml         every page, for search engines (robots.txt points here)
 *   /card/<jokeId>.png   the picture a joke link shows in link previews (share-card.js)
 *   /hit                 counts a page view, a tap on "Get the app" or a share (see "Counting visits")
 *
 * A list page shows 50 jokes as cards, the most laughed-at first; a tap opens a joke's
 * punchline in place. More pages are ?page=2 and so on. Every card shows the joke's
 * Funny and Not funny counts; voting itself is in the app.
 *
 * Everything but the joke page itself is built from the catalog file (catalog.js),
 * rebuilt daily, so these pages cost no Firestore read per joke and a joke added
 * today is listed from tomorrow. A joke's own page is read from Firestore, so it
 * works right away. Without the catalog file the lists and the sitemap answer 503.
 *
 * Any address that isn't a file in hosting/public comes here (the last rewrite in firebase.json),
 * so an unknown one gets this site's own "not found" page with a real 404.
 *
 * For search engines every page has its own title and description, a canonical address,
 * and schema.org data (breadcrumbs; the jokes on a list; the site and the app on Home).
 *
 * Try it on this machine (touches nothing):
 *   node functions/site.js --serve 8788          made-up jokes
 *   node functions/site.js --serve 8788 --live   the published catalog file
 * See the visit counts (reads production):
 *   node functions/site.js --stats 14            the last 14 days
 */

const zlib = require("zlib");
const {
  jokePage, jokeIdFromPath, relatedJokes, catalogReader, sitemap,
  page, escapeHtml, appStoreUrl, typeOf, jokeCard, bigJoke, compact, icon, tint, breadcrumbs, jokeList, splitJoke, teaser,
  CHARACTERS, TYPES, TOPICS, SITE,
} = require("./joke-page");
const { easternDateString, isOutOfSeason, thanksgivingDay, hasPunchline } = require("./daily-joke");
const { cardPng, cardIdFromPath } = require("./share-card");
const { FieldValue } = require("firebase-admin/firestore");

/** Jokes on one list page */
const PAGE_SIZE = 50;
/** A topic with fewer jokes has no page. The same number as the app (JokeTopic.minimumJokes) */
const MINIMUM_TOPIC_JOKES = 15;
/** The App Store campaign for the site's own pages; a shared joke's page keeps `share_card` */
const CAMPAIGN = "website";
const DAILY_PATH = "/joke-of-the-day";
const HOLIDAYS = new Set(["thanksgiving", "christmas", "halloween"]);

// ---------- What the site has, worked out from the catalog ----------

/** The holiday featured right now. Same windows as the app (JokeTopic.isInSeason): they never overlap */
function topicIsInSeason(topicId, dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  const thanksgiving = thanksgivingDay(year);
  switch (topicId) {
    case "halloween": return month === 10;
    case "thanksgiving": return month === 11 && day <= thanksgiving;
    case "christmas": return (month === 11 && day > thanksgiving) || month === 12;
    default: return false;
  }
}

/**
 * The list pages and the jokes on each.
 * @param {object[]} jokes catalog entries, sorted by ID
 * @param {string} today YYYY-MM-DD, Eastern Time
 */
function buildSite(jokes, today) {
  // Most laughed-at first; a holiday joke out of season goes last, as in the app's feeds
  const ordered = [...jokes].sort((a, b) =>
    (isOutOfSeason(a.tags, today) - isOutOfSeason(b.tags, today)) ||
    ((b.likes || 0) - (a.likes || 0)) ||
    (a.id < b.id ? -1 : 1));

  const funny = CHARACTERS.mr_funny;
  const sections = [];

  for (const [id, character] of Object.entries(CHARACTERS)) {
    sections.push({
      kind: "character", id, path: character.path, name: character.name, theme: character,
      heading: character.name, title: `${character.name}'s ${character.kind}`, noun: character.kind.toLowerCase(), lead: character.bio,
      jokes: ordered.filter((joke) => joke.character === id),
    });
  }
  for (const type of TYPES) {
    sections.push({
      kind: "type", id: type.id, path: type.path, name: type.name, theme: funny,
      heading: type.name, title: type.name, noun: type.name.toLowerCase(), blurb: type.blurb,
      jokes: ordered.filter((joke) => typeOf(joke) === type.id),
    });
  }
  for (const topic of TOPICS) {
    const inTopic = ordered.filter((joke) => (joke.tags || []).some((tag) => topic.tags.includes(tag)));
    if (inTopic.length < MINIMUM_TOPIC_JOKES) continue;
    sections.push({
      kind: "topic", id: topic.id, path: topic.path, name: topic.jokes || `${topic.name} Jokes`, short: topic.name, emoji: topic.emoji,
      theme: funny, heading: topic.jokes || `${topic.name} Jokes`, title: topic.jokes || `${topic.name} Jokes`,
      // Mid-sentence: "animal jokes", but "Christmas jokes"
      noun: HOLIDAYS.has(topic.id) ? `${topic.name} jokes` : (topic.jokes || `${topic.name} Jokes`).toLowerCase(), blurb: topic.blurb,
      inSeason: topicIsInSeason(topic.id, today), appArgument: `mrfunnyjokes://topic/${topic.id}`,
      jokes: inTopic,
    });
  }

  const listed = sections.filter((section) => section.jokes.length > 0);
  // In-season topic first, then the biggest, as in the app's browse grid
  const topics = listed.filter((section) => section.kind === "topic")
    .sort((a, b) => (b.inSeason - a.inSeason) || (b.jokes.length - a.jokes.length));
  return {
    today,
    jokes,
    byId: new Map(jokes.map((joke) => [joke.id, joke])),
    byPath: new Map(listed.map((section) => [section.path, section])),
    characters: listed.filter((section) => section.kind === "character"),
    types: listed.filter((section) => section.kind === "type"),
    topics,
  };
}

/** The pages a joke is listed on: its teller, its type, and up to two topics */
function linksFor(joke, site) {
  const character = site.characters.find((section) => section.id === joke.character);
  const type = site.types.find((section) => section.id === typeOf(joke));
  const tags = Array.isArray(joke.tags) ? joke.tags : [];
  const topics = site.topics
    .filter((section) => TOPICS.find((topic) => topic.id === section.id).tags.some((tag) => tags.includes(tag)))
    .slice(0, 2);
  return [character, type, ...topics].filter(Boolean).map((section) => ({ name: section.name, path: section.path }));
}

// ---------- Pieces of a page ----------

const count = (number, one, many) => `${compact(number)} ${number === 1 ? one : many}`;

/** A list page as a tile: a topic's emoji, its name, how many jokes */
function tile(section) {
  return `<a class="tile" href="${section.path}">
${section.kind === "topic" ? `<b aria-hidden="true">${section.emoji}</b>` : ""}
${escapeHtml(section.kind === "topic" ? section.short : section.name)}
<small>${count(section.jokes.length, "joke", "jokes")}</small>
</a>`;
}

/** Links to every list page. `except` is the page it is shown on */
function browse(site, except) {
  const others = (sections) => sections.filter((section) => section !== except);
  const block = (heading, html) => (html ? `<div class="head"><h2>${heading}</h2></div>\n${html}` : "");
  const people = site.characters.length
    ? `<div class="people">
${site.characters.map((section) => `<a class="person" href="${section.path}" style="${tint(section.theme)}">
<img src="/img/small/${section.theme.image}" alt="" loading="lazy" width="84" height="84">
${escapeHtml(section.name)}
<small>${escapeHtml(section.lead)}</small>
</a>`).join("\n")}
</div>`
    : "";
  const tiles = (sections) => (sections.length ? `<div class="tiles">\n${sections.map(tile).join("\n")}\n</div>` : "");
  return [
    block("Characters", people),
    block("Joke types", tiles(others(site.types))),
    block("Topics", tiles(others(site.topics))),
  ].filter(Boolean).join("\n");
}

// ---------- The Top 10 ----------

const TOP_PATH = "/top-10";
const NOT_FUNNY_PATH = "/top-10/not-funny";

/**
 * The ten jokes rated Funny most and the ten rated Not funny most, the same lists
 * as the app's Top 10 (`weekly_rankings/all_time`, rebuilt hourly by `aggregateRankings`).
 * Without that document the lists come from the catalog's own counts.
 * A ranked joke that isn't in the catalog yet is left out.
 *
 * @param {object|null} rankings the `weekly_rankings/all_time` document
 * @returns {{funny: {joke: object, count: number}[], notFunny: {joke: object, count: number}[], ratings: number}}
 */
function topTen(site, rankings) {
  const ranked = (entries) => (Array.isArray(entries) ? entries : [])
    .map((entry) => ({ joke: site.byId.get(entry.joke_id), count: Number(entry.count) || 0 }))
    .filter((entry) => entry.joke)
    .slice(0, 10);
  if (rankings && ranked(rankings.hilarious).length > 0) {
    return {
      funny: ranked(rankings.hilarious),
      notFunny: ranked(rankings.horrible),
      ratings: (Number(rankings.total_hilarious_ratings) || 0) + (Number(rankings.total_horrible_ratings) || 0),
    };
  }
  const most = (field) => site.jokes
    .filter((joke) => joke[field] > 0)
    .sort((a, b) => (b[field] - a[field]) || (a.id < b.id ? -1 : 1))
    .slice(0, 10)
    .map((joke) => ({ joke, count: joke[field] }));
  return {
    funny: most("likes"),
    notFunny: most("dislikes"),
    ratings: site.jokes.reduce((total, joke) => total + (joke.likes || 0) + (joke.dislikes || 0), 0),
  };
}

/** A Top 10 joke's card: its place, and the ranking's own count on the face it is ranked by */
function rankedCard(entry, index, side) {
  return jokeCard(entry.joke, { rank: index + 1, counts: { [side]: entry.count } });
}

/** Reads `weekly_rankings/all_time` every 10 minutes per function instance; a failed read keeps the last one */
function rankingsReader(db) {
  let held = null;
  let checkedAt = 0;
  return async () => {
    if (Date.now() - checkedAt < 600000) return held;
    try {
      const snapshot = await db.collection("weekly_rankings").doc("all_time").get();
      if (snapshot.exists) held = snapshot.data();
    } catch (error) {
      console.error("Reading the Top 10 failed", { message: error.message });
    }
    checkedAt = Date.now();
    return held;
  };
}

// ---------- Pages ----------

function listPage(section, site, pageNumber) {
  const pages = Math.ceil(section.jokes.length / PAGE_SIZE);
  const jokes = section.jokes.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE);
  const address = (number) => (number === 1 ? section.path : `${section.path}?page=${number}`);
  const total = `${section.jokes.length} ${section.jokes.length === 1 ? "joke" : "jokes"}`;
  const about = `${total}, the most laughed-at first. Tap one for the punchline.${pages > 1 ? ` Page ${pageNumber} of ${pages}.` : ""}`;
  // What a search result shows: how many there are, and one of them, so every list and
  // every page of a list reads differently
  const sample = jokes.map((joke) => {
    const { punchlineLines } = splitJoke(joke.text, joke.type);
    return `${teaser(joke.text, joke.type)} ${punchlineLines.join(" ")}`.trim();
  }).find((text) => text.length <= 110);
  const unit = /lines$/.test(section.noun) ? "Lines" : "Jokes";
  const description = pageNumber === 1
    ? `${sample ? `${sample} That and ${compact(section.jokes.length - 1)} more` : total.replace(/ jokes?$/, "")} ${section.noun} from ${section.kind === "character" ? section.name : "Mr. Funny and friends"}, the most laughed-at first.`
    : `Page ${pageNumber} of ${pages} of ${section.noun} from ${section.kind === "character" ? section.name : "Mr. Funny and friends"}.${sample ? ` ${sample}` : ""}`;

  const heading = section.kind === "character"
    ? `<div class="who tint" style="${tint(section.theme)}">
<img src="/img/small/${section.theme.image}" alt="" width="112" height="112">
<div><h1>${escapeHtml(section.heading)}</h1>
<p class="lead">${escapeHtml(section.lead)}</p></div>
</div>
<p class="lead">${about.replace(/ jokes?,/, ` ${escapeHtml(section.noun)},`)}</p>`
    : `<div class="intro"><h1>${escapeHtml(section.heading)}</h1>
<p class="lead">${section.blurb && pageNumber === 1 ? `${escapeHtml(section.blurb)} ` : ""}${about}</p></div>`;
  const pager = pages > 1
    ? `<nav class="pager" aria-label="Pages">
${pageNumber > 1 ? `<a class="btn plain" href="${address(pageNumber - 1)}" rel="prev">← Back</a>` : "<span></span>"}
<span class="nums">
${Array.from({ length: pages }, (_, index) => `<a href="${address(index + 1)}"${index + 1 === pageNumber ? ' aria-current="page"' : ""} aria-label="Page ${index + 1}">${index + 1}</a>`).join("\n")}
</span>
${pageNumber < pages ? `<a class="btn plain" href="${address(pageNumber + 1)}" rel="next">More jokes →</a>` : "<span></span>"}
</nav>`
    : "";
  // Every page of a list is one tap from every other, so no joke is many pages deep for a reader or a search engine.
  // On a character's page every joke has the same teller, so the row shows the joke type, as in the app
  const left = (joke) => {
    if (section.kind !== "character") return undefined;
    const type = site.types.find((other) => other.id === typeOf(joke));
    return type ? `<a class="teller" href="${type.path}">${escapeHtml(type.name)}</a>` : `<span class="teller"></span>`;
  };

  const body = `${heading}
<div class="grid" style="margin-top:22px">
${jokes.map((joke) => jokeCard(joke, { left: left(joke) })).join("\n")}
</div>
${pager}
${browse(site, section)}`;

  return page({
    title: `${section.title}${pageNumber > 1 ? `, Page ${pageNumber}` : (section.kind === "character" ? ` (${compact(section.jokes.length)})` : `: ${compact(section.jokes.length)} ${unit}, Funniest First`)} | Mr. Funny Jokes`,
    description,
    url: `${SITE}${address(pageNumber)}`,
    image: `${SITE}/img/${section.kind === "character" ? section.theme.image : "app-icon.png"}`,
    jsonLd: [breadcrumbs([section.title, section.path]), jokeList(jokes.map((joke) => joke.id))],
    body,
    appArgument: section.appArgument,
    campaign: CAMPAIGN,
  });
}

/**
 * @param {"funny"|"notFunny"} side which list
 * @param {object} top from `topTen`
 */
function topTenPage(site, top, side) {
  const isFunny = side === "funny";
  const entries = top[side];
  const tab = (name, path, face, current) =>
    `<a href="${path}"${current ? ' aria-current="page"' : ""}>${icon(face)}${name}</a>`;
  const body = `<div class="intro"><h1>${isFunny ? "Top 10 funniest jokes" : "Top 10 jokes rated Not funny"}</h1>
<p class="lead">The ten jokes readers rated ${isFunny ? "Funny" : "Not funny"} most.${top.ratings > 0 ? ` ${count(top.ratings, "rating", "ratings")} so far.` : ""}</p>
<nav class="seg" aria-label="Which Top 10">
${tab("Funny", TOP_PATH, "funny", isFunny)}
${tab("Not funny", NOT_FUNNY_PATH, "not", !isFunny)}
</nav></div>
${entries.length
    ? `<div class="list" style="margin-top:22px">
${entries.map((entry, index) => rankedCard(entry, index, side)).join("\n")}
</div>`
    : `<p class="lead">No ratings yet.</p>`}
${browse(site)}`;
  return page({
    title: `${isFunny ? "Top 10 Funniest Jokes, Voted by Readers" : "Top 10 Worst Jokes, Voted Not Funny by Readers"} | Mr. Funny Jokes`,
    description: `The ten jokes readers rated ${isFunny ? "Funny" : "Not funny"} most${top.ratings > 0 ? `, from ${count(top.ratings, "rating", "ratings")}` : ""} in Mr. Funny Jokes. The list is refreshed every hour. Tap a joke for the punchline.`,
    jsonLd: [
      breadcrumbs(isFunny ? ["Top 10 Funniest Jokes", TOP_PATH] : ["Top 10 Not Funny Jokes", NOT_FUNNY_PATH]),
      jokeList(entries.map((entry) => entry.joke.id)),
    ],
    url: `${SITE}${isFunny ? TOP_PATH : NOT_FUNNY_PATH}`,
    image: `${SITE}/img/app-icon.png`,
    body,
    campaign: CAMPAIGN,
  });
}

/**
 * @param {object|null} daily today's joke, a catalog entry
 * @param {object} top from `topTen`
 */
function homePage(site, daily, top) {
  const featured = site.topics.find((section) => section.inSeason);
  const body = `<section class="hero">
<div>
<h1>Dad jokes so bad they're good.</h1>
<p class="lead">Puns, pickup lines, knock-knocks and a new Joke of the Day, from Mr. Funny and friends.</p>
<p class="buttons"><a class="btn big" href="${escapeHtml(appStoreUrl(CAMPAIGN))}">Get the app</a>
<a class="btn big plain" href="${TOP_PATH}">See the Top 10</a></p>
</div>
${daily ? bigJoke(daily.id, daily, { label: "Joke of the Day", heading: "h2", links: linksFor(daily, site) }) : ""}
</section>
${top.funny.length ? `<div class="head"><h2>Top 10 jokes${top.ratings > 0 ? `<span>${count(top.ratings, "rating", "ratings")}</span>` : ""}</h2><a href="${TOP_PATH}">See all 10 →</a></div>
<div class="grid">
${top.funny.slice(0, 3).map((entry, index) => rankedCard(entry, index, "funny")).join("\n")}
</div>` : ""}
${featured ? `<a class="season" href="${featured.path}"><b aria-hidden="true">${featured.emoji}</b>
<span>${escapeHtml(featured.name)}<small>${count(featured.jokes.length, "joke", "jokes")}, in season now</small></span><i aria-hidden="true">→</i></a>` : ""}
${browse(site)}`;
  // "1,200+": the catalog's size, rounded down to a hundred
  const many = site.jokes.length >= 100 ? `${(Math.floor(site.jokes.length / 100) * 100).toLocaleString("en-US")}+ ` : "";
  const about = `${many ? `Over ${many.replace("+ ", "")} dad` : "Dad"} jokes, puns, knock-knock jokes and pickup lines, a new Joke of the Day and the Top 10 funniest, from Mr. Funny and friends.`;
  return page({
    title: `Mr. Funny Jokes: ${many}Dad Jokes, Knock-Knocks & Pickup Lines`,
    description: about,
    jsonLd: [
      // The name a search result shows for the site
      { "@context": "https://schema.org", "@type": "WebSite", name: "Mr. Funny Jokes", alternateName: "Mr. Funny", url: `${SITE}/` },
      { "@context": "https://schema.org", "@type": "Organization", name: "Mr. Funny Jokes", url: `${SITE}/`, logo: `${SITE}/img/app-icon.png` },
      {
        "@context": "https://schema.org", "@type": "MobileApplication", name: "Mr. Funny Jokes",
        operatingSystem: "iOS", applicationCategory: "EntertainmentApplication", description: about,
        image: `${SITE}/img/app-icon.png`, installUrl: appStoreUrl(CAMPAIGN), url: `${SITE}/`,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
    ],
    url: `${SITE}/`,
    image: `${SITE}/img/app-icon.png`,
    body,
    campaign: CAMPAIGN,
  });
}

function notFoundPage(site) {
  const body = `<div class="intro"><h1>That page isn't here.</h1>
<p class="lead">Plenty of jokes are, though.</p></div>
${browse(site)}`;
  return page({
    title: "Page not found | Mr. Funny Jokes",
    description: "That page isn't here.",
    noindex: true,
    url: `${SITE}/`,
    image: `${SITE}/img/app-icon.png`,
    body,
    campaign: CAMPAIGN,
  });
}

function sitemapUrls(site) {
  return [
    `${SITE}/`,
    `${SITE}${DAILY_PATH}`,
    `${SITE}${TOP_PATH}`,
    `${SITE}${NOT_FUNNY_PATH}`,
    ...[...site.byPath.keys()].map((path) => `${SITE}${path}`),
    ...site.jokes.map((joke) => `${SITE}/j/${joke.id}`),
  ];
}

// ---------- Today's joke ----------

/** A stand-in for a day with no `daily_jokes` document: the same joke all day, in season, with a punchline */
function fallbackDailyJoke(site) {
  const pool = site.jokes.filter((joke) => hasPunchline(joke.text) && !isOutOfSeason(joke.tags, site.today));
  if (pool.length === 0) return null;
  let hash = 0;
  for (const letter of site.today) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return pool[hash % pool.length];
}

/** "2026-12-10" as "December 10, 2026" */
function longDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}

/** Reads `daily_jokes/<today>` once a day per function instance */
function dailyJokeReader(db) {
  let held = { date: null, id: null };
  return async (site) => {
    if (held.date !== site.today) {
      try {
        const snapshot = await db.collection("daily_jokes").doc(site.today).get();
        const id = snapshot.exists ? snapshot.data().joke_id : null;
        // Kept only once the day has a joke, so one picked later today is still found
        if (typeof id === "string") held = { date: site.today, id };
      } catch (error) {
        console.error("Reading the joke of the day failed", { message: error.message });
      }
    }
    const picked = held.date === site.today ? site.byId.get(held.id) : null;
    return picked || fallbackDailyJoke(site);
  };
}

// ---------- Counting visits ----------
//
// No analytics service, no cookies and nothing about the visitor is kept. Each page
// sends one small request when it opens, one when an App Store link is tapped and one when a joke is shared;
// all that is stored is a count for the day (`web_stats/<date>`, Eastern Time):
//   views.<kind>       page views: home, joke, daily, top10, list, other
//   pages.<page>       views of each list page, e.g. dad-jokes, jokes_christmas
//   sources.<source>   where a visit came from, for views that arrived from outside the site
//   app_clicks.<kind>  taps on "Get the app", by the kind of page they were on
//   shares.<kind>      jokes shared (the share sheet finished, or the link was copied), the same way
// Every name comes from a fixed list, so a made-up request can't add fields.

const STATS_COLLECTION = "web_stats";
const LIST_PATHS = new Set([...Object.values(CHARACTERS), ...TYPES, ...TOPICS].map((section) => section.path));

function pageKind(path) {
  if (path === "/") return "home";
  if (path === DAILY_PATH) return "daily";
  if (path === TOP_PATH || path === NOT_FUNNY_PATH) return "top10";
  if (jokeIdFromPath(path)) return "joke";
  if (LIST_PATHS.has(path)) return "list";
  return "other";
}

const SOURCES = [
  ["google", /(^|\.)google\./], ["bing", /(^|\.)bing\.com$/], ["duckduckgo", /(^|\.)duckduckgo\.com$/],
  ["yahoo", /(^|\.)yahoo\./], ["facebook", /(^|\.)(facebook|fb)\.com$/], ["instagram", /(^|\.)instagram\.com$/],
  ["x", /(^|\.)(twitter|x)\.com$|^t\.co$/], ["reddit", /(^|\.)reddit\.com$/], ["pinterest", /(^|\.)pinterest\./],
  ["tiktok", /(^|\.)tiktok\.com$/], ["youtube", /(^|\.)youtube\.com$/],
];
const FIREBASE_HOSTS = /^mr-funny-jokes\.(web\.app|firebaseapp\.com)$/;
const OWN_HOSTS = /^(mrfunnyjokes\.app|mr-funny-jokes\.(web\.app|firebaseapp\.com)|localhost|127\.0\.0\.1)$/;

/** Null for a move from one page of the site to another. "direct" covers typed addresses and links opened from apps */
function visitSource(referrerHost) {
  const host = String(referrerHost || "").toLowerCase().replace(/^www\./, "");
  if (!host) return "direct";
  if (OWN_HOSTS.test(host)) return null;
  const known = SOURCES.find(([, pattern]) => pattern.test(host));
  return known ? known[0] : "other";
}

/** What one request adds to the day's document, or null for a request that isn't a count */
function hitCounts(query, increment) {
  const path = String(query.p || "").slice(0, 200).replace(/(.)\/+$/, "$1");
  if (!path.startsWith("/")) return null;
  const kind = pageKind(path);
  if (query.e === "app") return { app_clicks: { [kind]: increment } };
  if (query.e === "share") return { shares: { [kind]: increment } };
  if (query.e !== "view") return null;

  const counts = { views: { [kind]: increment } };
  if (kind === "list") counts.pages = { [path.slice(1).replace(/\//g, "_")]: increment };
  const source = visitSource(query.r);
  if (source) counts.sources = { [source]: increment };
  return counts;
}

// ---------- Serving ----------

/**
 * Express-style handler.
 * @param db the Firestore instance, for a joke's own page and the joke of the day
 * @param {() => Promise<{gzip: Buffer} | null>} loadCatalog `loadCatalog` from catalog.js
 */
function createHandler(db, loadCatalog) {
  const catalog = catalogReader(loadCatalog);
  const dailyJoke = dailyJokeReader(db);
  const rankings = rankingsReader(db);

  // Rebuilt when the catalog is re-read or the day changes (a season can start)
  let built = null;
  const currentSite = async () => {
    const jokes = await catalog();
    const today = easternDateString();
    if (!built || built.jokes !== jokes || built.today !== today) {
      built = { jokes, today, site: buildSite(jokes || [], today), ready: Boolean(jokes) };
    }
    return built;
  };

  const HOUR = "public, max-age=300, s-maxage=3600";
  // Pages that change at midnight Eastern
  const TEN_MINUTES = "public, max-age=300, s-maxage=600";
  const send = (res, status, cache, html) => res.set("Cache-Control", cache).status(status).send(html);

  return async (req, res) => {
    const path = req.path.length > 1 ? req.path.replace(/\/+$/, "") : req.path;

    if (path === "/hit") {
      const counts = req.method === "POST" ? hitCounts(req.query || {}, FieldValue.increment(1)) : null;
      if (counts) {
        try {
          await db.collection(STATS_COLLECTION).doc(easternDateString()).set(counts, { merge: true });
        } catch (error) {
          console.error("Counting a visit failed", { message: error.message });
        }
      }
      return res.set("Cache-Control", "no-store").status(204).send("");
    }
    // The site also answers at Firebase's own addresses (mr-funny-jokes.web.app); send those to
    // the real one, so search engines and links know one address per page
    const host = String((req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "").split(",")[0].trim().toLowerCase();
    if (FIREBASE_HOSTS.test(host)) {
      return res.set("Cache-Control", "public, max-age=3600").redirect(301, `${SITE}${req.originalUrl || req.url || path}`);
    }
    // "/dad-jokes/" is "/dad-jokes": one address per page (Hosting's trailingSlash setting doesn't cover a function's pages)
    if (req.path !== path && req.method === "GET") {
      const query = String(req.originalUrl || req.url || "").split("?")[1];
      return res.set("Cache-Control", "public, max-age=3600").redirect(301, `${SITE}${path}${query ? `?${query}` : ""}`);
    }
    const { site, ready } = await currentSite();
    const related = (id, joke) => ({ ...relatedJokes(id, joke, site.jokes), links: linksFor(joke, site) });
    const home = async () => homePage(site, await dailyJoke(site), topTen(site, await rankings()));

    if (path === "/sitemap.xml") {
      if (!ready) return send(res, 503, "no-store", "The sitemap is not ready yet");
      res.set("Content-Type", "application/xml; charset=utf-8");
      return send(res, 200, "public, max-age=3600, s-maxage=3600", sitemap(sitemapUrls(site)));
    }

    const cardId = cardIdFromPath(path);
    if (cardId) {
      let joke = site.byId.get(cardId);
      if (!joke) {
        try {
          const snapshot = await db.collection("jokes").doc(cardId).get();
          if (snapshot.exists) joke = snapshot.data();
        } catch (error) {
          console.error("Reading a joke for its card failed", { id: cardId, message: error.message });
        }
      }
      if (!joke || typeof joke.text !== "string") return send(res, 404, "public, max-age=60", "No such joke");
      res.set("Content-Type", "image/png");
      // A day at the CDN: the picture changes only when the joke's text is edited
      return send(res, 200, "public, max-age=86400, s-maxage=86400", cardPng(joke));
    }

    const id = jokeIdFromPath(path);
    if (id) {
      try {
        const snapshot = await db.collection("jokes").doc(id).get();
        if (snapshot.exists) {
          const joke = snapshot.data();
          return send(res, 200, HOUR, jokePage(id, joke, related(id, joke)));
        }
      } catch (error) {
        console.error("Joke page failed", { id, message: error.message });
      }
      // A joke link that doesn't name a joke shows the home page, as the app opens Home
      return send(res, 200, "public, max-age=60", await home());
    }

    if (path === "/") return send(res, 200, TEN_MINUTES, await home());

    if (path === TOP_PATH || path === NOT_FUNNY_PATH) {
      if (!ready) return send(res, 503, "no-store", "The Top 10 is not ready yet");
      const side = path === TOP_PATH ? "funny" : "notFunny";
      return send(res, 200, TEN_MINUTES, topTenPage(site, topTen(site, await rankings()), side));
    }

    if (path === DAILY_PATH) {
      const joke = await dailyJoke(site);
      if (!joke) return send(res, 503, "no-store", "The joke of the day is not ready yet");
      return send(res, 200, TEN_MINUTES, jokePage(joke.id, joke, related(joke.id, joke), {
        label: "Joke of the Day", title: "Joke of the Day", url: `${SITE}${DAILY_PATH}`, path: DAILY_PATH, campaign: CAMPAIGN,
        description: `The joke of the day for ${longDate(site.today)}: ${teaser(joke.text, joke.type)} Tap for the punchline. A new joke every day from Mr. Funny and friends.`,
      }));
    }

    const section = site.byPath.get(path);
    if (section) {
      const pages = Math.ceil(section.jokes.length / PAGE_SIZE);
      const asked = req.query && req.query.page !== undefined ? String(req.query.page) : "1";
      const pageNumber = /^[1-9]\d{0,3}$/.test(asked) ? parseInt(asked, 10) : 0;
      // ?page=1 is the same page as no ?page, which is the address search engines should keep
      if (pageNumber >= 1 && pageNumber <= pages) return send(res, 200, HOUR, listPage(section, site, pageNumber));
    } else if (!ready) {
      return send(res, 503, "no-store", "This page is not ready yet");
    }

    return send(res, 404, "public, max-age=300, s-maxage=600", notFoundPage(site));
  };
}

module.exports = {
  createHandler, buildSite, linksFor, listPage, homePage, topTenPage, topTen, notFoundPage, sitemapUrls,
  topicIsInSeason, fallbackDailyJoke, hitCounts, visitSource, pageKind, PAGE_SIZE, MINIMUM_TOPIC_JOKES,
};

// ---------- Command line: the site on this machine ----------

if (require.main === module) {
  const fs = require("fs");
  const path = require("path");
  const { buildCatalogFile, syntheticDocuments } = require("./catalog");

  const args = process.argv.slice(2);
  const port = parseInt(args[args.indexOf("--serve") + 1], 10);
  const statsDays = args.includes("--stats") ? parseInt(args[args.indexOf("--stats") + 1], 10) || 14 : 0;
  if (!statsDays && (!args.includes("--serve") || !port)) {
    console.error("Usage: node functions/site.js --serve <port> [--live]\n       node functions/site.js --stats [days]");
    process.exit(1);
  }

  const printStats = async () => {
    const { initializeApp, cert } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const keyPath = path.join(__dirname, "..", "scripts", "serviceAccountKey.json");
    initializeApp(fs.existsSync(keyPath) ? { credential: cert(JSON.parse(fs.readFileSync(keyPath, "utf8"))) } : { projectId: "mr-funny-jokes" });
    const today = easternDateString();
    const first = easternDateString(new Date(Date.now() - (statsDays - 1) * 86400000));
    const snapshot = await getFirestore().collection(STATS_COLLECTION)
      .where("__name__", ">=", first).where("__name__", "<=", today).get();
    const sum = (group) => Object.values(group || {}).reduce((total, value) => total + value, 0);
    const list = (group) => Object.entries(group || {}).sort((a, b) => b[1] - a[1]).map(([name, value]) => `${name} ${value}`).join(", ") || "none";
    const totals = { views: {}, pages: {}, sources: {}, app_clicks: {}, shares: {} };
    console.log("date        views  app taps  sources");
    for (const doc of snapshot.docs) {
      const day = doc.data();
      console.log(`${doc.id}  ${String(sum(day.views)).padStart(5)}  ${String(sum(day.app_clicks)).padStart(8)}  ${list(day.sources)}`);
      for (const group of Object.keys(totals)) {
        for (const [name, value] of Object.entries(day[group] || {})) totals[group][name] = (totals[group][name] || 0) + value;
      }
    }
    console.log(`\nLast ${statsDays} days: ${sum(totals.views)} views, ${sum(totals.app_clicks)} taps on Get the app`);
    console.log(`Views by kind of page: ${list(totals.views)}`);
    console.log(`List pages: ${list(totals.pages)}`);
    console.log(`Where visits came from: ${list(totals.sources)}`);
    console.log(`App taps by kind of page: ${list(totals.app_clicks)}`);
    console.log(`Shares by kind of page: ${list(totals.shares)}`);
  };

  (statsDays ? printStats : async () => {
    let gzip;
    if (args.includes("--live")) {
      const response = await fetch(`${SITE}/catalog/jokes.json`);
      if (!response.ok) throw new Error(`The catalog file answered ${response.status}`);
      gzip = zlib.gzipSync(Buffer.from(await response.arrayBuffer()));
    } else {
      gzip = buildCatalogFile(syntheticDocuments(300)).gzip;
    }
    const jokes = new Map(JSON.parse(zlib.gunzipSync(gzip).toString("utf8")).jokes.map((joke) => [joke.id, joke]));

    // Stands in for Firestore: the jokes are the ones in the file, no day has a joke picked,
    // and a count that would be written is printed instead
    const db = {
      collection: (name) => ({
        doc: (id) => ({
          get: async () => ({ exists: name === "jokes" && jokes.has(id), data: () => jokes.get(id) }),
          set: async (data) => console.log(`${name}/${id} +1`, JSON.stringify(Object.fromEntries(Object.entries(data).map(([group, names]) => [group, Object.keys(names)])))),
        }),
      }),
    };
    const handler = createHandler(db, async () => ({ gzip }));
    const publicFolder = path.join(__dirname, "..", "hosting", "public");
    const types = { ".jpg": "image/jpeg", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8" };

    require("http").createServer((req, res) => {
      const url = new URL(req.url, "http://localhost");
      req.path = url.pathname;
      req.query = Object.fromEntries(url.searchParams);
      // Firebase Hosting serves files in hosting/public before any function
      const file = path.join(publicFolder, path.normalize(req.path));
      if (req.path !== "/" && file.startsWith(publicFolder) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
        res.end(fs.readFileSync(file));
        return;
      }
      res.set = (name, value) => { res.setHeader(name, value); return res; };
      res.status = (code) => { res.statusCode = code; return res; };
      res.send = (body) => {
        if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(body);
      };
      handler(req, res).catch((error) => {
        console.error(error);
        res.statusCode = 500;
        res.end(String(error));
      });
    }).listen(port, () => console.log(`${jokes.size} jokes on http://localhost:${port}/`));
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
