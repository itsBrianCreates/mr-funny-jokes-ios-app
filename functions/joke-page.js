/**
 * The mrfunnyjokes.app website.
 *
 *   /j/<jokeId>   one joke: setup, tap for the punchline, who told it, Get the app,
 *                 then Next joke and a few more jokes like it
 *   /             home page: app name, one line, Get the app
 *   /sitemap.xml  every joke page, for search engines (robots.txt points here)
 *
 * Pages are built on request, so a joke added to Firestore has a page right away.
 * People with the app never see /j/ pages: the link is a Universal Link and opens
 * the app (see hosting/public/.well-known/apple-app-site-association).
 *
 * The links between jokes and the sitemap come from the catalog file (catalog.js),
 * rebuilt daily, so a joke added today is linked to from tomorrow. Without the file
 * a joke page is served with no links and the sitemap answers 503.
 *
 * Try it on this machine (touches nothing):
 *   node functions/joke-page.js --serve 8788          made-up jokes
 *   node functions/joke-page.js --serve 8788 --live   the published catalog file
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

const CHARACTERS = {
  mr_funny: { name: "Mr. Funny", image: "mr-funny.jpg", bg: "#FDCA01", ink: "#2A1F00", pill: "#FFFFFF", pillInk: "#2A1F00" },
  mr_love: { name: "Mr. Love", image: "mr-love.jpg", bg: "#D91C72", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#B01552" },
  mr_bad: { name: "Mr. Bad", image: "mr-bad.jpg", bg: "#EA2A20", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#C81F15" },
  mr_sad: { name: "Mr. Sad", image: "mr-sad.jpg", bg: "#067AF0", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#0A3F80" },
  mr_potty: { name: "Mr. Potty", image: "mr-potty.jpg", bg: "#4F270E", ink: "#FFF3DC", pill: "#FFF3DC", pillInk: "#50260E" },
};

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
 */
function page({ title, description, url, image, theme, body, appArgument, cta = true, after = "" }) {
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
<meta name="twitter:card" content="summary">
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
.label{margin-top:34px;font-size:16px;font-weight:800}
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
.more ul{list-style:none;margin-top:8px}
.more li a{display:block;padding:14px 0;border-top:1px solid color-mix(in srgb,currentColor 22%,transparent);
  color:inherit;text-decoration:none;font-size:19px;line-height:1.25;font-weight:800;text-wrap:balance}
@media (prefers-reduced-motion:reduce){.pop{animation:none}}
</style>
</head>
<body>
<main>
${body}
${cta ? `<a class="cta" href="${escapeHtml(appStoreUrl())}">Get the app</a>` : ""}
<p class="sub">Mr. Funny Jokes for iPhone · <a href="/privacy">Privacy</a></p>
</main>
${after}
</body>
</html>`;
}

function brand() {
  return `<a class="brand" href="/"><img src="/img/app-icon.png" alt="">Mr. Funny Jokes</a>`;
}

function homePage() {
  const theme = CHARACTERS.mr_funny;
  const body = `<div class="content">
${brand()}
<h1 style="margin-top:34px">Dad jokes so bad they're good.</h1>
<p class="label" style="margin-top:16px;font-weight:700">Puns, pickup lines, knock-knocks and a new Joke of the Day, from Mr. Funny and friends.</p>
</div>
<div class="face" role="presentation"></div>
<div class="spacer"></div>`;
  return page({
    title: "Mr. Funny Jokes",
    description: "Dad jokes, puns, pickup lines and a new Joke of the Day, from Mr. Funny and friends.",
    url: `${SITE}/`,
    image: `${SITE}/img/app-icon.png`,
    theme,
    body,
  });
}

/** The setup as link text: a setup that stops mid-sentence ends in "…", as on the app's cards */
function teaser(text, type) {
  const { setup, isKnockKnock, setupLines } = splitJoke(text, type);
  if (isKnockKnock) return setupLines.join(" ");
  const line = setup.replace(/\s*\n\s*/g, " ");
  if (/[.?!…"”’')]$/.test(line)) return line;
  return `${line.replace(/[,;:]$/, "")}…`;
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

/** @param {{next: object|null, more: object[]}} [related] from `relatedJokes` */
function jokePage(id, joke, related = { next: null, more: [] }) {
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { setup, punchline, isKnockKnock, setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const url = `${SITE}/j/${id}`;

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
  const after = related.more.length
    ? `<nav class="more" aria-label="More jokes">
<h2>More jokes</h2>
<ul>
${related.more.map((other) => `<li><a href="/j/${escapeHtml(other.id)}">${escapeHtml(teaser(other.text, other.type))}</a></li>`).join("\n")}
</ul>
</nav>`
    : "";
  const body = `<div class="content">
${brand()}
<p class="label">${escapeHtml(theme.name)}</p>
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
    title,
    description: `${hasPunchline ? "Tap for the punchline. " : ""}A joke from ${theme.name} in Mr. Funny Jokes.`,
    url,
    image: `${SITE}/img/${theme.image}`,
    theme,
    body,
    appArgument: url,
    after,
  });
}

// ---------- The catalog, for links and the sitemap ----------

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

function sitemap(jokes) {
  const urls = [`${SITE}/`, ...jokes.map((joke) => `${SITE}/j/${joke.id}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `<url><loc>${escapeHtml(url)}</loc></url>`).join("\n")}
</urlset>
`;
}

/**
 * Express-style handler, given the Firestore instance to read jokes from and,
 * for the links between jokes and the sitemap, `loadCatalog` from catalog.js.
 */
function createHandler(db, loadCatalog) {
  const catalog = catalogReader(loadCatalog);

  return async (req, res) => {
    if (req.path === "/sitemap.xml") {
      const jokes = await catalog();
      if (!jokes) {
        res.set("Cache-Control", "no-store").status(503).send("The sitemap is not ready yet");
        return;
      }
      res.set("Content-Type", "application/xml; charset=utf-8");
      res.set("Cache-Control", "public, max-age=3600, s-maxage=3600");
      res.status(200).send(sitemap(jokes));
      return;
    }

    const id = jokeIdFromPath(req.path);
    if (id) {
      try {
        const [snapshot, jokes] = await Promise.all([db.collection("jokes").doc(id).get(), catalog()]);
        if (snapshot.exists) {
          const joke = snapshot.data();
          res.set("Cache-Control", "public, max-age=300, s-maxage=3600");
          res.status(200).send(jokePage(id, joke, relatedJokes(id, joke, jokes)));
          return;
        }
      } catch (error) {
        console.error("Joke page failed", { id, message: error.message });
      }
    }
    // The home page, and any joke link that doesn't name a joke
    res.set("Cache-Control", id ? "public, max-age=60" : "public, max-age=300, s-maxage=3600");
    res.status(200).send(homePage());
  };
}

module.exports = {
  createHandler, homePage, jokePage, splitJoke, jokeIdFromPath, appStoreUrl,
  relatedJokes, teaser, sitemap, page, brand, escapeHtml, CHARACTERS, SITE,
};

// ---------- Command line: the site on this machine ----------

if (require.main === module) {
  const fs = require("fs");
  const path = require("path");
  const { buildCatalogFile, syntheticDocuments } = require("./catalog");

  const args = process.argv.slice(2);
  const port = parseInt(args[args.indexOf("--serve") + 1], 10);
  if (!args.includes("--serve") || !port) {
    console.error("Usage: node functions/joke-page.js --serve <port> [--live]");
    process.exit(1);
  }

  (async () => {
    let gzip;
    if (args.includes("--live")) {
      const response = await fetch(`${SITE}/catalog/jokes.json`);
      if (!response.ok) throw new Error(`The catalog file answered ${response.status}`);
      gzip = zlib.gzipSync(Buffer.from(await response.arrayBuffer()));
    } else {
      gzip = buildCatalogFile(syntheticDocuments(300)).gzip;
    }
    const jokes = new Map(JSON.parse(zlib.gunzipSync(gzip).toString("utf8")).jokes.map((joke) => [joke.id, joke]));

    // Stands in for Firestore: the jokes are the ones in the file
    const db = {
      collection: () => ({
        doc: (id) => ({ get: async () => ({ exists: jokes.has(id), data: () => jokes.get(id) }) }),
      }),
    };
    const handler = createHandler(db, async () => ({ gzip }));
    const publicFolder = path.join(__dirname, "..", "hosting", "public");
    const types = { ".jpg": "image/jpeg", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8" };

    require("http").createServer((req, res) => {
      req.path = new URL(req.url, "http://localhost").pathname;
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
      handler(req, res);
    }).listen(port, () => {
      const first = [...jokes.keys()][0];
      console.log(`${jokes.size} jokes on http://localhost:${port}/j/${first} and /sitemap.xml`);
    });
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
