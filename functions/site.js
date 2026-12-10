/**
 * The mrfunnyjokes.app website: every page but the newsletter's.
 *
 *   /                    home: today's joke, the characters, joke types, topics
 *   /joke-of-the-day     today's joke, the same one the app and the widget show
 *   /dad-jokes, /knock-knock-jokes, /pickup-lines      a joke type
 *   /mr-funny, /mr-potty, /mr-bad, /mr-love, /mr-sad   a character
 *   /jokes/<topic>       a topic, e.g. /jokes/christmas (the app's Search tab topics)
 *   /j/<jokeId>          one joke (joke-page.js)
 *   /sitemap.xml         every page, for search engines (robots.txt points here)
 *   /card/<jokeId>.png   the picture a joke link shows in link previews (share-card.js)
 *   /hit                 counts a page view or a tap on "Get the app" (see "Counting visits")
 *
 * A list page shows 50 jokes, the most laughed-at first; a tap opens a joke's
 * punchline in place. More pages are ?page=2 and so on.
 *
 * Everything but the joke page itself is built from the catalog file (catalog.js),
 * rebuilt daily, so these pages cost no Firestore read per joke and a joke added
 * today is listed from tomorrow. A joke's own page is read from Firestore, so it
 * works right away. Without the catalog file the lists and the sitemap answer 503.
 *
 * A new page needs its address in firebase.json's hosting rewrites.
 *
 * Try it on this machine (touches nothing):
 *   node functions/site.js --serve 8788          made-up jokes
 *   node functions/site.js --serve 8788 --live   the published catalog file
 * See the visit counts (reads production):
 *   node functions/site.js --stats 14            the last 14 days
 */

const zlib = require("zlib");
const {
  jokePage, splitJoke, jokeIdFromPath, relatedJokes, teaser, catalogReader, sitemap,
  page, brand, escapeHtml, appStoreUrl, typeOf, CHARACTERS, TYPES, TOPICS, SITE,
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
      heading: character.name, title: `${character.name}'s Jokes`, lead: character.bio,
      jokes: ordered.filter((joke) => joke.character === id),
    });
  }
  for (const type of TYPES) {
    sections.push({
      kind: "type", id: type.id, path: type.path, name: type.name, theme: funny,
      heading: type.name, title: type.name,
      jokes: ordered.filter((joke) => typeOf(joke) === type.id),
    });
  }
  for (const topic of TOPICS) {
    const inTopic = ordered.filter((joke) => (joke.tags || []).some((tag) => topic.tags.includes(tag)));
    if (inTopic.length < MINIMUM_TOPIC_JOKES) continue;
    sections.push({
      kind: "topic", id: topic.id, path: topic.path, name: `${topic.name} Jokes`, short: topic.name, emoji: topic.emoji,
      theme: funny, heading: `${topic.name} Jokes`, title: `${topic.name} Jokes`,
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

function topBar() {
  return `<div class="top">
${brand()}
<a class="get" href="${escapeHtml(appStoreUrl(CAMPAIGN))}">Get the app</a>
</div>`;
}

/** One joke in a list: the setup, and a tap opens the punchline under it */
function jokeRow(joke, { href = `/j/${joke.id}`, linkText = "Open this joke →" } = {}) {
  const { punchlineLines } = splitJoke(joke.text, joke.type);
  const setup = escapeHtml(teaser(joke.text, joke.type));
  if (punchlineLines.length === 0) return `<li><a href="${escapeHtml(href)}">${setup}</a></li>`;
  return `<li><details>
<summary>${setup}</summary>
<p><span class="punch">${escapeHtml(punchlineLines.join("\n"))}</span></p>
<a class="open" href="${escapeHtml(href)}">${escapeHtml(linkText)}</a>
</details></li>`;
}

function chip(section) {
  const label = section.kind === "topic" ? `<span aria-hidden="true">${section.emoji}</span> ${escapeHtml(section.short)}` : escapeHtml(section.name);
  return `<a class="chip" href="${section.path}">${label}</a>`;
}

/** Links to every list page. `except` is the page it is shown on */
function browse(site, except) {
  const others = (sections) => sections.filter((section) => section !== except);
  const block = (heading, html) => (html ? `<h2 class="h">${heading}</h2>\n${html}` : "");
  const people = site.characters.length
    ? `<div class="people">
${site.characters.map((section) => `<a href="${section.path}"><img src="/img/${section.theme.image}" alt="" loading="lazy" width="72" height="72">${escapeHtml(section.name)}</a>`).join("\n")}
</div>`
    : "";
  const chips = (sections) => (sections.length ? `<div class="chips">\n${sections.map(chip).join("\n")}\n</div>` : "");
  return [
    block("Characters", people),
    block("Joke types", chips(others(site.types))),
    block("Topics", chips(others(site.topics))),
  ].filter(Boolean).join("\n");
}

// ---------- Pages ----------

function listPage(section, site, pageNumber) {
  const pages = Math.ceil(section.jokes.length / PAGE_SIZE);
  const jokes = section.jokes.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE);
  const address = (number) => (number === 1 ? section.path : `${section.path}?page=${number}`);
  const count = `${section.jokes.length} ${section.jokes.length === 1 ? "joke" : "jokes"}`;

  const heading = section.kind === "character"
    ? `<div class="who"><img src="/img/${section.theme.image}" alt="" width="64" height="64"><h1>${escapeHtml(section.heading)}</h1></div>`
    : `<h1 style="margin-top:34px">${escapeHtml(section.heading)}</h1>`;
  const pager = pages > 1
    ? `<nav class="pager" aria-label="Pages">
${pageNumber > 1 ? `<a href="${address(pageNumber - 1)}" rel="prev">← Back</a>` : "<span></span>"}
${pageNumber < pages ? `<a href="${address(pageNumber + 1)}" rel="next">More jokes →</a>` : "<span></span>"}
</nav>`
    : "";

  const body = `${topBar()}
${heading}
${section.lead ? `<p class="lead">${escapeHtml(section.lead)}</p>` : ""}
<p class="lead">${count}. Tap one for the punchline.${pages > 1 ? ` Page ${pageNumber} of ${pages}.` : ""}</p>
<ul class="jokes">
${jokes.map((joke) => jokeRow(joke)).join("\n")}
</ul>
${pager}
${browse(site, section)}`;

  return page({
    title: `${section.title}${pageNumber > 1 ? `, page ${pageNumber}` : ""} | Mr. Funny Jokes`,
    description: `${count} from ${section.kind === "character" ? section.name : "Mr. Funny and friends"}. Tap a joke for the punchline.`,
    url: `${SITE}${address(pageNumber)}`,
    image: `${SITE}/img/${section.kind === "character" ? section.theme.image : "app-icon.png"}`,
    theme: section.theme,
    body,
    appArgument: section.appArgument,
    tall: false,
    campaign: CAMPAIGN,
  });
}

/** @param {object|null} daily today's joke, a catalog entry */
function homePage(site, daily) {
  const featured = site.topics.find((section) => section.inSeason);
  const body = `${topBar()}
<h1 style="margin-top:34px">Dad jokes so bad they're good.</h1>
<p class="lead">Puns, pickup lines, knock-knocks and a new Joke of the Day, from Mr. Funny and friends.</p>
${daily ? `<h2 class="h">Joke of the Day</h2>
<ul class="jokes">
${jokeRow(daily, { href: DAILY_PATH, linkText: "Open the Joke of the Day →" })}
</ul>` : ""}
${featured ? `<h2 class="h">In season</h2>
<div class="chips"><a class="chip" href="${featured.path}"><span aria-hidden="true">${featured.emoji}</span> ${featured.jokes.length} ${escapeHtml(featured.name)}</a></div>` : ""}
${browse(site)}`;
  return page({
    title: "Mr. Funny Jokes: dad jokes, knock-knocks and pickup lines",
    description: "Dad jokes, puns, pickup lines and a new Joke of the Day, from Mr. Funny and friends.",
    url: `${SITE}/`,
    image: `${SITE}/img/app-icon.png`,
    theme: CHARACTERS.mr_funny,
    body,
    tall: false,
    campaign: CAMPAIGN,
  });
}

function notFoundPage(site) {
  const body = `${topBar()}
<h1 style="margin-top:34px">That page isn't here.</h1>
<p class="lead">Plenty of jokes are, though.</p>
${browse(site)}`;
  return page({
    title: "Page not found | Mr. Funny Jokes",
    description: "That page isn't here.",
    url: `${SITE}/`,
    image: `${SITE}/img/app-icon.png`,
    theme: CHARACTERS.mr_funny,
    body,
    tall: false,
    campaign: CAMPAIGN,
  });
}

function sitemapUrls(site) {
  return [
    `${SITE}/`,
    `${SITE}${DAILY_PATH}`,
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
// sends one small request when it opens and one when an App Store link is tapped;
// all that is stored is a count for the day (`web_stats/<date>`, Eastern Time):
//   views.<kind>       page views: home, joke, daily, list, other
//   pages.<page>       views of each list page, e.g. dad-jokes, jokes_christmas
//   sources.<source>   where a visit came from, for views that arrived from outside the site
//   app_clicks.<kind>  taps on "Get the app", by the kind of page they were on
// Every name comes from a fixed list, so a made-up request can't add fields.

const STATS_COLLECTION = "web_stats";
const LIST_PATHS = new Set([...Object.values(CHARACTERS), ...TYPES, ...TOPICS].map((section) => section.path));

function pageKind(path) {
  if (path === "/") return "home";
  if (path === DAILY_PATH) return "daily";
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
    const { site, ready } = await currentSite();
    const related = (id, joke) => ({ ...relatedJokes(id, joke, site.jokes), links: linksFor(joke, site) });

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
      return send(res, 200, "public, max-age=60", homePage(site, await dailyJoke(site)));
    }

    if (path === "/") return send(res, 200, TEN_MINUTES, homePage(site, await dailyJoke(site)));

    if (path === DAILY_PATH) {
      const joke = await dailyJoke(site);
      if (!joke) return send(res, 503, "no-store", "The joke of the day is not ready yet");
      return send(res, 200, TEN_MINUTES, jokePage(joke.id, joke, related(joke.id, joke), {
        label: "Joke of the Day", title: "Joke of the Day", url: `${SITE}${DAILY_PATH}`,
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
  createHandler, buildSite, linksFor, listPage, homePage, notFoundPage, sitemapUrls,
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
    const totals = { views: {}, pages: {}, sources: {}, app_clicks: {} };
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
