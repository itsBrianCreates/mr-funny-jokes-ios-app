/**
 * One joke's page on mrfunnyjokes.app, and what every page of the site shares:
 * the page shell, the characters, joke types and topics, and the catalog reader.
 * The other pages and the routing are in site.js.
 *
 *   /j/<jokeId>   one joke: setup, tap for the punchline, who told it, Get the app,
 *                 then Next joke, a few more jokes like it and where to find more
 *
 * People with the app never see /j/ pages: the link is a Universal Link and opens
 * the app (see hosting/public/.well-known/apple-app-site-association).
 */

const zlib = require("zlib");

const APP_STORE_ID = "6755938017";

// TODO(Brian): paste the provider token from App Store Connect
// (Analytics > Sources > Campaign link generator shows it as "pt").
// Until it is set, campaign links are left without pt and App Analytics
// will not attribute installs to the campaign.
const PROVIDER_TOKEN = "REPLACE_WITH_PROVIDER_TOKEN";
const CAMPAIGN_TOKEN = "share_card";

const SITE = "https://mrfunnyjokes.app";

// `path` is the character's page; `bio` is the one in the app (Character.swift)
const CHARACTERS = {
  mr_funny: { name: "Mr. Funny", path: "/mr-funny", image: "mr-funny.jpg", bg: "#FDCA01", ink: "#2A1F00", pill: "#FFFFFF", pillInk: "#2A1F00",
    bio: "Dad jokes so good, they're bad. So bad, they're good. Your kids will hate you. You're welcome." },
  mr_love: { name: "Mr. Love", path: "/mr-love", image: "mr-love.jpg", bg: "#D91C72", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#B01552",
    bio: "Pickup lines so smooth, they actually work. Trust me. I've never been rejected. Not once." },
  mr_bad: { name: "Mr. Bad", path: "/mr-bad", image: "mr-bad.jpg", bg: "#EA2A20", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#C81F15",
    bio: "Dark humor for twisted minds. If you laughed at that funeral scene, you're in the right place." },
  mr_sad: { name: "Mr. Sad", path: "/mr-sad", image: "mr-sad.jpg", bg: "#067AF0", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#0A3F80",
    bio: "Jokes so bleak they circle back to funny. Laugh now, cry later. Or both at once." },
  mr_potty: { name: "Mr. Potty", path: "/mr-potty", image: "mr-potty.jpg", bg: "#4F270E", ink: "#FFF3DC", pill: "#FFF3DC", pillInk: "#50260E",
    bio: "Farts, butts, and bodily functions. Juvenile? Absolutely. Hilarious? Also yes." },
};

// The three joke types the app filters by. Any other `type` value counts as a dad joke, as in the app.
const TYPES = [
  { id: "dad_joke", name: "Dad Jokes", path: "/dad-jokes" },
  { id: "knock_knock", name: "Knock-Knock Jokes", path: "/knock-knock-jokes" },
  { id: "pickup_line", name: "Pickup Lines", path: "/pickup-lines" },
];

function typeOf(joke) {
  return joke.type === "knock_knock" || joke.type === "pickup_line" ? joke.type : "dad_joke";
}

// The same topics as the app's Search tab (JokeTopic.all), each a group of tags.
// Keep the two lists in step. A topic gets a page once it has 15 jokes (site.js).
const TOPICS = [
  { id: "thanksgiving", name: "Thanksgiving", emoji: "🦃", tags: ["thanksgiving"] },
  { id: "christmas", name: "Christmas", emoji: "🎄", tags: ["christmas"] },
  { id: "halloween", name: "Halloween", emoji: "🎃", tags: ["halloween"] },
  { id: "food", name: "Food", emoji: "🍕", tags: ["food"] },
  { id: "animals", name: "Animals", emoji: "🐶", tags: ["animals"] },
  { id: "science_tech", name: "Science & Tech", emoji: "🔬", tags: ["science", "technology", "tech"] },
  { id: "family", name: "Family", emoji: "👨‍👩‍👧", tags: ["family"] },
  { id: "health", name: "Health", emoji: "🩺", tags: ["health"] },
  { id: "work", name: "Work", emoji: "💼", tags: ["work"] },
  { id: "romance", name: "Romance", emoji: "💘", tags: ["romantic", "romance", "relationships", "sweet"] },
  { id: "travel", name: "Travel", emoji: "✈️", tags: ["travel"] },
  { id: "school", name: "School", emoji: "🎒", tags: ["school"] },
  { id: "sports", name: "Sports", emoji: "⚽️", tags: ["sports"] },
  { id: "weather_nature", name: "Nature", emoji: "🌦️", tags: ["weather", "nature"] },
  { id: "music", name: "Music", emoji: "🎵", tags: ["music"] },
  { id: "movies", name: "Movies", emoji: "🎬", tags: ["movies"] },
].map((topic) => ({ ...topic, path: `/jokes/${topic.name.toLowerCase().replace(/[^a-z]+/g, "-")}` }));

function appStoreUrl(campaign = CAMPAIGN_TOKEN) {
  const params = new URLSearchParams({ ct: campaign, mt: "8" });
  if (PROVIDER_TOKEN && !PROVIDER_TOKEN.startsWith("REPLACE_")) params.set("pt", PROVIDER_TOKEN);
  return `https://apps.apple.com/app/id${APP_STORE_ID}?${params}`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Firestore joke IDs are 20 letters and digits; anything else is not a joke link */
function jokeIdFromPath(path) {
  const match = /^\/j\/([A-Za-z0-9_-]{6,64})\/?$/.exec(path);
  return match ? match[1] : null;
}

/**
 * Same rule as the app's JokeTextParser: a blank line marks the punchline.
 * Knock-knock jokes come back as one line per part.
 */
function splitJoke(text, type) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  const parts = clean.split(/\n[ \t]*\n\s*/);
  let setup = (parts[0] || "").trim();
  let punchline = parts.slice(1).join("\n").trim();
  const isKnockKnock = type === "knock_knock" || /^knock/i.test(clean);
  const lines = (part) => part.split("\n").map((line) => line.trim()).filter(Boolean);

  // Older knock-knocks have no blank line, and many are a single line. The
  // punchline starts at the last "... who?", which never matches "Who's there?"
  if (isKnockKnock && !punchline) {
    const whos = [...clean.matchAll(/[^.?!\n]*\bwho\?/gi)];
    const last = whos[whos.length - 1];
    if (last && last.index > 0) {
      const sentences = (part) => (part.match(/[^.?!\n]+[.?!]*/g) || []).map((s) => s.trim()).filter(Boolean);
      const who = last[0].trim();
      const answer = clean.slice(last.index + last[0].length).replace(/\s*\n\s*/g, " ").trim();
      const setupLines = sentences(clean.slice(0, last.index));
      const punchlineLines = [who, answer].filter(Boolean);
      return {
        setup: setupLines.join("\n"),
        punchline: punchlineLines.join("\n"),
        isKnockKnock,
        setupLines,
        punchlineLines,
      };
    }
  }

  return { setup, punchline, isKnockKnock, setupLines: lines(setup), punchlineLines: lines(punchline) };
}

/**
 * `cta: false` leaves out "Get the app", for pages with a button of their own.
 * `after` is drawn under the first screen, reached by scrolling.
 * `tall: false` is for pages that are a list, not one screen: no full-height first screen.
 * `campaign` is the App Store campaign the button reports (default `share_card`).
 * `largeImage: true` says `image` is a 1200 x 630 card (share-card.js), shown full width in link previews.
 *
 * Every page counts its own view and taps on an App Store link (see "Counting visits" in site.js).
 */
function page({ title, description, url, image, theme, body, appArgument, cta = true, after = "", tall = true, campaign, largeImage = false }) {
  const line = "color-mix(in srgb,currentColor 22%,transparent)";
  const smartBanner = `app-id=${APP_STORE_ID}${appArgument ? `, app-argument=${appArgument}` : ""}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="theme-color" content="${theme.bg}">
<meta name="apple-itunes-app" content="${escapeHtml(smartBanner)}">
<link rel="canonical" href="${escapeHtml(url)}">
<link rel="icon" href="/img/app-icon.png">
<link rel="apple-touch-icon" href="/img/app-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Mr. Funny Jokes">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:image" content="${escapeHtml(image)}">
${largeImage ? `<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">` : `<meta name="twitter:card" content="summary">`}
<style>
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{min-height:100vh;min-height:100dvh;background:${theme.bg};color:${theme.ink};
  font-family:ui-rounded,"SF Pro Rounded",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  display:flex;flex-direction:column;align-items:center;overflow-x:hidden}
main{position:relative;width:100%;max-width:560px;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;
  padding:max(28px,env(safe-area-inset-top)) 24px max(24px,env(safe-area-inset-bottom))}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px;color:inherit;text-decoration:none}
.brand img{width:36px;height:36px;border-radius:9px}
main.flow{min-height:0}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.get{flex:none;padding:10px 15px;border-radius:999px;background:#000;color:#fff;font-size:14px;font-weight:800;text-decoration:none}
.label{margin-top:34px;font-size:16px;font-weight:800}
.label a{color:inherit;text-decoration:none}
.lead{margin-top:12px;font-size:17px;line-height:1.35;font-weight:700}
.h{margin-top:34px;font-size:16px;font-weight:800;opacity:.8}
.who{display:flex;align-items:center;gap:14px;margin-top:34px}
.who img{width:64px;height:64px;border-radius:50%}
.who h1{margin-top:0}
.jokes{list-style:none;margin-top:14px}
.jokes li{border-top:1px solid ${line}}
.jokes li:last-child{border-bottom:1px solid ${line}}
.jokes summary,.jokes li>a{display:block;list-style:none;cursor:pointer;padding:16px 0;color:inherit;text-decoration:none;
  font-size:20px;line-height:1.25;font-weight:800;text-wrap:balance}
.jokes summary::-webkit-details-marker{display:none}
.jokes .punch{display:inline-block;padding:.5em .75em;border-radius:.8em;background:${theme.pill};color:${theme.pillInk};
  font-size:19px;line-height:1.2;font-weight:900;white-space:pre-line;box-shadow:0 8px 20px rgba(0,0,0,.12)}
.jokes .open{display:block;padding:14px 0 16px;color:inherit;font-size:14px;font-weight:700;opacity:.85}
.pager{display:flex;justify-content:space-between;gap:12px;margin-top:8px}
.pager a{padding:14px 0;color:inherit;font-size:16px;font-weight:800}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.chip{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 15px;border-radius:999px;
  background:${theme.pill};color:${theme.pillInk};font-size:15px;font-weight:800;text-decoration:none}
.people{display:flex;justify-content:space-between;gap:8px;margin-top:14px}
.people a{flex:1 1 0;min-width:0;color:inherit;text-align:center;text-decoration:none;font-size:13px;font-weight:800}
.people img{display:block;width:100%;max-width:72px;aspect-ratio:1;margin:0 auto 6px;border-radius:50%;object-fit:cover}
main.flow .cta{margin-top:34px}
h1{margin-top:12px;font-size:clamp(30px,9.4vw,46px);line-height:1.12;font-weight:900;letter-spacing:-.01em;text-wrap:balance}
h1.long{font-size:clamp(24px,7vw,34px)}
.pill{display:inline-block;margin-top:20px;padding:.5em .75em;border-radius:.8em;background:${theme.pill};color:${theme.pillInk};
  font-size:clamp(23px,7vw,34px);line-height:1.15;font-weight:900;transform:rotate(-2deg);transform-origin:left center;
  box-shadow:0 10px 24px rgba(0,0,0,.14)}
.pill.long{font-size:clamp(19px,5.4vw,26px);transform:none}
.reveal{margin-top:22px;border:0;background:none;color:inherit;font:inherit;font-size:16px;font-weight:800;opacity:.8;cursor:pointer;padding:10px 0}
.next{display:inline-block;margin-top:22px;padding:10px 0;color:inherit;font-size:16px;font-weight:800}
.hidden{display:none}
.pop{animation:pop .42s cubic-bezier(.3,1.5,.5,1)}
@keyframes pop{from{opacity:0;transform:scale(.5) rotate(-2deg)}}
.chat{margin-top:16px;display:flex;flex-direction:column;gap:10px}
.bubble{max-width:82%;padding:.5em .8em;border-radius:1em;font-size:clamp(20px,6vw,28px);line-height:1.15;font-weight:900}
.bubble.teller{align-self:flex-start;background:${theme.pill};color:${theme.pillInk};border-bottom-left-radius:.3em}
.bubble.reply{align-self:flex-end;background:rgba(0,0,0,.72);color:#fff;border-bottom-right-radius:.3em}
.spacer{flex:1;min-height:200px}
.face{position:absolute;right:-24px;bottom:96px;width:min(78%,360px);aspect-ratio:1;z-index:0;pointer-events:none;
  background:url(/img/${theme.image}) center/cover;
  -webkit-mask-image:linear-gradient(to right,transparent,#000 22%),linear-gradient(to bottom,transparent,#000 16%);
  -webkit-mask-composite:source-in;mask-image:linear-gradient(to right,transparent,#000 22%),linear-gradient(to bottom,transparent,#000 16%);
  mask-composite:intersect}
.content{position:relative;z-index:1}
.cta{position:relative;z-index:1;display:block;text-align:center;text-decoration:none;background:#000;color:#fff;
  font-size:18px;font-weight:800;padding:17px 20px;border-radius:999px}
.sub{position:relative;z-index:1;margin-top:12px;text-align:center;font-size:13px;font-weight:600;opacity:.8}
.sub a{color:inherit}
.more{width:100%;max-width:560px;padding:8px 24px max(32px,env(safe-area-inset-bottom))}
.more h2{font-size:16px;font-weight:800;opacity:.8}
.more ul{list-style:none;margin:8px 0 12px}
.more li a{display:block;padding:14px 0;border-top:1px solid color-mix(in srgb,currentColor 22%,transparent);
  color:inherit;text-decoration:none;font-size:19px;line-height:1.25;font-weight:800;text-wrap:balance}
@media (prefers-reduced-motion:reduce){.pop{animation:none}}
</style>
</head>
<body>
<main${tall ? "" : ' class="flow"'}>
${body}
${cta ? `<a class="cta" href="${escapeHtml(appStoreUrl(campaign))}">Get the app</a>` : ""}
<p class="sub">Mr. Funny Jokes for iPhone · <a href="/privacy">Privacy</a></p>
</main>
${after}
<script>
(function () {
  if (!navigator.sendBeacon || navigator.webdriver) return;
  var from = "";
  try { from = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
  function count(what) {
    navigator.sendBeacon("/hit?e=" + what + "&p=" + encodeURIComponent(location.pathname) + "&r=" + encodeURIComponent(from));
  }
  count("view");
  document.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest('a[href*="apps.apple.com"]');
    if (link) count("app");
  });
})();
</script>
</body>
</html>`;
}

function brand() {
  return `<a class="brand" href="/"><img src="/img/app-icon.png" alt="">Mr. Funny Jokes</a>`;
}

/** The setup as link text: a setup that stops mid-sentence ends in "…", as on the app's cards */
function teaser(text, type) {
  const { setup, isKnockKnock, setupLines } = splitJoke(text, type);
  if (isKnockKnock) return setupLines.join(" ");
  const line = setup.replace(/\s*\n\s*/g, " ");
  // "…the word "poop,"" becomes "…the word "poop…""
  if (/[,;:]["”’']?$/.test(line)) return line.replace(/[,;:](["”’']?)$/, "…$1");
  if (/[.?!…"”’')]$/.test(line)) return line;
  return `${line}…`;
}

const NOT_A_TOPIC = new Set(["wordplay"]);

/**
 * The jokes a joke page links to: the next one, and a few more like it.
 * "Next" is the following joke in ID order (wrapping), so the Next links run through
 * every joke once. "More" are the ones after that sharing a topic, then the teller.
 * The same joke always gets the same links.
 *
 * @param {object[]} jokes catalog entries, sorted by ID
 */
function relatedJokes(id, joke, jokes, count = 4) {
  if (!jokes || jokes.length === 0) return { next: null, more: [] };
  let start = jokes.findIndex((other) => other.id > id);
  if (start < 0) start = 0;
  const following = [...jokes.slice(start), ...jokes.slice(0, start)].filter((other) => other.id !== id);
  const [next, ...rest] = following;

  const topics = (Array.isArray(joke.tags) ? joke.tags : []).filter((tag) => !NOT_A_TOPIC.has(tag));
  const sharesTopic = (other) => (other.tags || []).some((tag) => topics.includes(tag));
  const more = [];
  for (const matches of [sharesTopic, (other) => other.character === joke.character, () => true]) {
    for (const other of rest) {
      if (more.length === count) break;
      if (!more.includes(other) && matches(other)) more.push(other);
    }
  }
  return { next: next || null, more };
}

/**
 * @param {{next: object|null, more: object[], links?: {name: string, path: string}[]}} [related]
 *   `next` and `more` from `relatedJokes`; `links` are the pages this joke is listed on
 * @param {{label?: string, title?: string, url?: string}} [options] for a page that shows a joke
 *   under another address, like the joke of the day
 */
function jokePage(id, joke, related = {}, options = {}) {
  related = { next: null, more: [], links: [], ...related };
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { setup, punchline, isKnockKnock, setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const jokeUrl = `${SITE}/j/${id}`;
  const url = options.url || jokeUrl;

  let jokeHtml;
  if (isKnockKnock) {
    const bubble = (line, hidden) => {
      const isReply = /^who['’]s there/i.test(line) || /who\?$/i.test(line);
      return `<div class="bubble ${isReply ? "reply" : "teller"}${hidden ? " hidden js-punch" : ""}">${escapeHtml(line)}</div>`;
    };
    jokeHtml = `<div class="chat">
${setupLines.map((line) => bubble(line, false)).join("\n")}
${punchlineLines.map((line) => bubble(line, true)).join("\n")}
</div>`;
  } else {
    const long = setup.length > 90 ? " long" : "";
    const longPill = punchline.length > 60 ? " long" : "";
    jokeHtml = `<h1 class="${long.trim()}">${escapeHtml(setup)}</h1>
${punchline ? `<div><div class="pill${longPill} hidden js-punch">${escapeHtml(punchline)}</div></div>` : ""}`;
  }

  const hasPunchline = punchlineLines.length > 0;
  // Shown once the punchline is out, where "Tap for the punchline" was
  const nextLink = related.next
    ? `<p><a class="next js-next${hasPunchline ? " hidden" : ""}" href="/j/${escapeHtml(related.next.id)}">Next joke →</a></p>`
    : "";
  const moreList = related.more.length
    ? `<h2>More jokes</h2>
<ul>
${related.more.map((other) => `<li><a href="/j/${escapeHtml(other.id)}">${escapeHtml(teaser(other.text, other.type))}</a></li>`).join("\n")}
</ul>`
    : "";
  const chips = related.links.length
    ? `<div class="chips">
${related.links.map((link) => `<a class="chip" href="${escapeHtml(link.path)}">${escapeHtml(link.name)}</a>`).join("\n")}
</div>`
    : "";
  const after = moreList || chips ? `<nav class="more" aria-label="More jokes">\n${moreList}\n${chips}\n</nav>` : "";
  const teller = theme.path && related.links.some((link) => link.path === theme.path)
    ? `<a href="${theme.path}">${escapeHtml(theme.name)}</a>`
    : escapeHtml(theme.name);
  const body = `<div class="content">
${brand()}
<p class="label">${options.label ? `${escapeHtml(options.label)} · ` : ""}${teller}</p>
${jokeHtml}
${hasPunchline ? `<button class="reveal js-reveal" type="button">👆 Tap for the punchline</button>` : ""}
${nextLink}
</div>
<div class="face" role="img" aria-label="${escapeHtml(theme.name)}"></div>
<div class="spacer"></div>
<noscript><style>.hidden{display:revert}.reveal{display:none}</style></noscript>
<script>
(function () {
  var button = document.querySelector(".js-reveal");
  if (!button) return;
  function reveal() {
    var parts = document.querySelectorAll(".js-punch");
    parts.forEach(function (el, i) {
      setTimeout(function () { el.classList.remove("hidden"); el.classList.add("pop"); }, i * 550);
    });
    var next = document.querySelector(".js-next");
    if (next) setTimeout(function () { next.classList.remove("hidden"); }, parts.length * 550);
    button.remove();
    document.removeEventListener("click", onClick);
  }
  function onClick(event) { if (!event.target.closest("a")) reveal(); }
  document.addEventListener("click", onClick);
})();
</script>`;

  // The link preview shows the setup only, so the punchline is still a surprise
  const title = isKnockKnock ? setupLines.join(" ") : setup;
  return page({
    title: options.title ? `${options.title}: ${title}` : title,
    description: `${hasPunchline ? "Tap for the punchline. " : ""}A joke from ${theme.name} in Mr. Funny Jokes.`,
    url,
    image: `${SITE}/card/${id}.png`,
    largeImage: true,
    theme,
    body,
    appArgument: jokeUrl,
    after,
  });
}

// ---------- The catalog, which every page but the joke itself is built from ----------

/** How long one function instance keeps the catalog before reading it again */
const MEMORY_SECONDS = 300;

/**
 * The catalog's jokes, sorted by ID, kept in memory between requests.
 * Resolves to null when there is no file; a file that can't be re-read leaves the last one in use.
 * @param {() => Promise<{gzip: Buffer} | null>} [load] `loadCatalog` from catalog.js
 */
function catalogReader(load) {
  let held = null;
  let checkedAt = 0;
  let pending = null;

  return () => {
    if (!load) return Promise.resolve(null);
    if (Date.now() - checkedAt < MEMORY_SECONDS * 1000) return Promise.resolve(held);
    if (!pending) {
      pending = (async () => {
        try {
          const stored = await load();
          if (stored) {
            held = JSON.parse(zlib.gunzipSync(stored.gzip).toString("utf8")).jokes
              .filter((joke) => typeof joke.text === "string" && joke.sfw !== false && jokeIdFromPath(`/j/${joke.id}`))
              .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          }
        } catch (error) {
          console.error("Reading the catalog for joke links failed", { message: error.message });
        }
        checkedAt = Date.now();
        pending = null;
        return held;
      })();
    }
    return pending;
  };
}

/** @param {string[]} urls full addresses */
function sitemap(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `<url><loc>${escapeHtml(url)}</loc></url>`).join("\n")}
</urlset>
`;
}

module.exports = {
  jokePage, splitJoke, jokeIdFromPath, appStoreUrl, relatedJokes, teaser, catalogReader, sitemap,
  page, brand, escapeHtml, typeOf, CHARACTERS, TYPES, TOPICS, SITE,
};
