/**
 * One joke's page on mrfunnyjokes.app, and what every page of the site shares:
 * the page shell, the characters, joke types and topics, and the catalog reader.
 * The other pages and the routing are in site.js.
 *
 *   /j/<jokeId>   one joke as a big card: setup, tap for the punchline, who told it,
 *                 its Funny and Not funny counts and Share, then Next joke, where
 *                 to find more like it and a few more jokes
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

// `path` is the character's page; `kind` is what they tell, for page titles and descriptions (search engines); `bio` is the one in the app (Character.swift).
// `bright` and `brightInk` are the app's full screen colors (JokePalette), with Mr. Funny's
// yellow a step softer: the web pages tint a card with `bright` and draw the punchline in it. `bg`, `ink` and `pill` are the
// stronger colors of the link-preview picture (share-card.js).
const CHARACTERS = {
  mr_funny: { name: "Mr. Funny", kind: "Dad Jokes", path: "/mr-funny", image: "mr-funny.jpg", bright: "#FFD84D", brightInk: "#2A1F00", tintBackground: "var(--soft)", bg: "#FDCA01", ink: "#2A1F00", pill: "#FFFFFF", pillInk: "#2A1F00",
    bio: "Dad jokes so good, they're bad. So bad, they're good. Your kids will hate you. You're welcome." },
  mr_love: { name: "Mr. Love", kind: "Pickup Lines", path: "/mr-love", image: "mr-love.jpg", bright: "#FF5CA5", brightInk: "#260412", bg: "#D91C72", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#B01552",
    bio: "Pickup lines so smooth, they actually work. Trust me. I've never been rejected. Not once." },
  mr_bad: { name: "Mr. Bad", kind: "Dark Humor Jokes", path: "/mr-bad", image: "mr-bad.jpg", bright: "#FF4C41", brightInk: "#220403", bg: "#EA2A20", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#C81F15",
    bio: "Dark humor for twisted minds. If you laughed at that funeral scene, you're in the right place." },
  mr_sad: { name: "Mr. Sad", kind: "Sad Jokes", path: "/mr-sad", image: "mr-sad.jpg", bright: "#57A9FF", brightInk: "#041A33", bg: "#067AF0", ink: "#FFFFFF", pill: "#FFFFFF", pillInk: "#0A3F80",
    bio: "Jokes so bleak they circle back to funny. Laugh now, cry later. Or both at once." },
  mr_potty: { name: "Mr. Potty", kind: "Potty Humor Jokes", path: "/mr-potty", image: "mr-potty.jpg", bright: "#D0975C", brightInk: "#1F0E04", bg: "#4F270E", ink: "#FFF3DC", pill: "#FFF3DC", pillInk: "#50260E",
    bio: "Farts, butts, and bodily functions. Juvenile? Absolutely. Hilarious? Also yes." },
};

// The three joke types the app filters by. `one` is a single joke of the type and `blurb` the line under
// a list page's heading; both are for search engines as much as readers. Any other `type` value counts as a dad joke, as in the app.
const TYPES = [
  { id: "dad_joke", name: "Dad Jokes", one: "dad joke", path: "/dad-jokes",
    blurb: "Puns, groaners and one-liners that get an eye roll and a laugh at the same time." },
  { id: "knock_knock", name: "Knock-Knock Jokes", one: "knock-knock joke", path: "/knock-knock-jokes",
    blurb: "Knock, knock. Who's there? Every knock-knock joke we have, from the classics to ones you haven't heard." },
  { id: "pickup_line", name: "Pickup Lines", one: "pickup line", path: "/pickup-lines",
    blurb: "Cheesy, smooth and funny pickup lines, for breaking the ice or making someone groan." },
];

function typeOf(joke) {
  return joke.type === "knock_knock" || joke.type === "pickup_line" ? joke.type : "dad_joke";
}

// The same topics as the app's Search tab (JokeTopic.all), each a group of tags.
// Keep the two lists in step. A topic gets a page once it has 15 jokes (site.js).
// `jokes` is the page's heading where the name plus "Jokes" reads wrong ("Animals Jokes");
// `blurb` is the line under the heading.
const TOPICS = [
  { id: "thanksgiving", name: "Thanksgiving", blurb: "Turkey, stuffing and family jokes to tell at the Thanksgiving table.", emoji: "🦃", tags: ["thanksgiving"] },
  { id: "christmas", name: "Christmas", blurb: "Santa, reindeer, elves and snowmen: jokes for Christmas cards, stockings and the dinner table.", emoji: "🎄", tags: ["christmas"] },
  { id: "halloween", name: "Halloween", blurb: "Ghosts, skeletons, witches and pumpkins: jokes that are more silly than spooky.", emoji: "🎃", tags: ["halloween"] },
  { id: "food", name: "Food", blurb: "Jokes about pizza, cheese, fruit, coffee and everything else on the menu.", emoji: "🍕", tags: ["food"] },
  { id: "animals", name: "Animals", jokes: "Animal Jokes", blurb: "Jokes about dogs, cats, cows, fish, birds and the rest of the animal kingdom.", emoji: "🐶", tags: ["animals"] },
  { id: "science_tech", name: "Science & Tech", blurb: "Jokes about atoms, space, math, computers and robots.", emoji: "🔬", tags: ["science", "technology", "tech"] },
  { id: "family", name: "Family", blurb: "Jokes about moms, dads, kids and the relatives you see at the holidays.", emoji: "👨‍👩‍👧", tags: ["family"] },
  { id: "health", name: "Health", blurb: "Jokes about doctors, dentists, the gym and the human body.", emoji: "🩺", tags: ["health"] },
  { id: "work", name: "Work", blurb: "Jokes about the office, bosses, meetings and jobs of every kind.", emoji: "💼", tags: ["work"] },
  { id: "romance", name: "Romance", blurb: "Jokes and lines about love, dating and marriage.", emoji: "💘", tags: ["romantic", "romance", "relationships", "sweet"] },
  { id: "travel", name: "Travel", blurb: "Jokes about planes, cars, vacations and getting lost on the way.", emoji: "✈️", tags: ["travel"] },
  { id: "school", name: "School", blurb: "Jokes about teachers, homework, math class and the school day.", emoji: "🎒", tags: ["school"] },
  { id: "sports", name: "Sports", blurb: "Jokes about baseball, football, golf, soccer and the people who play them.", emoji: "⚽️", tags: ["sports"] },
  { id: "weather_nature", name: "Nature", blurb: "Jokes about trees, rain, the ocean, the weather and the great outdoors.", emoji: "🌦️", tags: ["weather", "nature"] },
  { id: "music", name: "Music", blurb: "Jokes about bands, instruments, singers and songs.", emoji: "🎵", tags: ["music"] },
  { id: "movies", name: "Movies", jokes: "Movie Jokes", blurb: "Jokes about movies, actors and movie theaters.", emoji: "🎬", tags: ["movies"] },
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

// ---------- Small pieces every page uses ----------

/** 1234 becomes 1.2K, as in the app (JokeEngagement.compact) */
function compact(value) {
  const number = Math.max(0, Math.round(Number(value) || 0));
  const short = (amount) => (amount < 10 ? amount.toFixed(1).replace(/\.0$/, "") : String(Math.round(amount)));
  if (number < 1000) return String(number);
  if (number < 1000000) return `${short(number / 1000)}K`;
  return `${short(number / 1000000)}M`;
}

const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;

/**
 * The teller's color, for a card that is tinted with it and a punchline drawn in it.
 * Mr. Funny's tint is the yellow of the "Get the app" box (`--soft`): a light mix of
 * his yellow could not be told from the cream page.
 */
const tint = (theme) => `--t:${theme.bright};--ti:${theme.brightInk}${theme.tintBackground ? `;--tb:${theme.tintBackground}` : ""}`;

// The two faces are the app's (FaceIcon): a yellow laughing one for Funny, a red frowning one for Not funny
const ICONS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
<symbol id="i-funny" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#FFC928"/><path d="M6.2 9.9q1.8-2.5 3.6 0M14.2 9.9q1.8-2.5 3.6 0" fill="none" stroke="#3A2A00" stroke-width="1.7" stroke-linecap="round"/><path d="M6 13h12a6 6 0 0 1-12 0z" fill="#3A2A00"/></symbol>
<symbol id="i-not" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#F0554A"/><circle cx="8.3" cy="9.8" r="1.4" fill="#3A0A06"/><circle cx="15.7" cy="9.8" r="1.4" fill="#3A0A06"/><path d="M7.6 17.2q4.4-4.2 8.8 0" fill="none" stroke="#3A0A06" stroke-width="1.8" stroke-linecap="round"/></symbol>
<symbol id="i-share" viewBox="0 0 24 24"><path d="M12 15V3.5M7.5 7.5 12 3l4.5 4.5M5 11.5v7A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</svg>`;

// One soft look for the whole site: a cream page, white cards, and the tellers' colors
// only as a light tint on a card and at full strength on a punchline. Light and dark.
const STYLE = `
:root{color-scheme:light dark;--bg:#FFFAEB;--card:#FFFFFF;--ink:#2A1F00;--soft:#FFF0BF;--btn:#2A1F00;--btn-ink:#FFFAEB;
  --mix:15%;--shadow:0 1px 2px rgba(70,50,0,.05),0 8px 24px rgba(70,50,0,.06);--t:#FFD84D;--ti:#2A1F00}
@media (prefers-color-scheme:dark){:root{--bg:#171512;--card:#24211B;--ink:#F6EEDC;--soft:#33291A;--btn:#FFD84A;--btn-ink:#2A1F00;
  --mix:18%;--shadow:none}}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{--quiet:color-mix(in srgb,var(--ink) 68%,transparent);--line:color-mix(in srgb,var(--ink) 10%,transparent);
  --wash:color-mix(in srgb,var(--ink) 7%,transparent);
  min-height:100vh;min-height:100dvh;background:var(--bg);color:var(--ink);
  font-family:ui-rounded,"SF Pro Rounded",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;overflow-x:hidden}
[hidden],.hidden{display:none!important}
.wait{visibility:hidden}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
a{color:inherit}
.wrap{width:100%;max-width:1080px;margin:0 auto;padding:0 max(20px,env(safe-area-inset-right)) 0 max(20px,env(safe-area-inset-left))}
.wrap.narrow{max-width:560px}
.bar{padding:max(14px,env(safe-area-inset-top)) 0 14px}
.bar .wrap{display:flex;align-items:center;gap:22px}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px;text-decoration:none;white-space:nowrap}
.brand img{width:36px;height:36px;border-radius:9px}
.bar nav{display:none;gap:22px;margin-left:auto}
.bar nav a{font-size:15px;font-weight:700;color:var(--quiet);text-decoration:none;white-space:nowrap}
.bar nav a:hover{color:var(--ink)}
.bar .btn{margin-left:auto}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border:0;border-radius:999px;
  background:var(--btn);color:var(--btn-ink);font:inherit;font-size:15px;font-weight:800;text-decoration:none;white-space:nowrap;cursor:pointer}
.btn.plain{background:var(--wash);color:var(--ink)}
.btn.big{min-height:52px;padding:0 24px;font-size:17px}
h1{font-size:clamp(30px,5vw,50px);line-height:1.08;font-weight:900;letter-spacing:-.015em;text-wrap:balance}
.lead{margin-top:14px;max-width:38em;font-size:18px;line-height:1.45;font-weight:600;color:var(--quiet)}
.label{margin-top:16px;font-size:17px;line-height:1.4;font-weight:700}
.buttons{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.intro{margin-top:26px}
.head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:44px 0 14px}
.head h2{font-size:22px;font-weight:900}
.head span{margin-left:10px;font-size:15px;font-weight:700;color:var(--quiet)}
.head a{font-size:15px;font-weight:800;white-space:nowrap}
.hero{display:grid;gap:26px;margin-top:20px;align-items:center}
.tint,.card.tint{background:var(--tb,color-mix(in srgb,var(--t) var(--mix),var(--card)))}

.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px}
.list{display:grid;gap:14px;max-width:720px}
.card{display:flex;flex-direction:column;min-width:0;padding:18px 18px 4px;border-radius:20px;background:var(--card);
  border:1px solid var(--line);box-shadow:var(--shadow)}
.rank{margin-bottom:6px;font-size:14px;font-weight:900;color:var(--quiet)}
.card summary,.card .solo{display:block;list-style:none;cursor:pointer;text-decoration:none;
  font-size:19px;line-height:1.3;font-weight:800;text-wrap:pretty}
.card summary::-webkit-details-marker{display:none}
.hint{display:block;margin-top:8px;font-size:13px;font-weight:700;color:var(--quiet)}
details[open] .hint{display:none}
.punch{display:inline-block;margin-top:12px;padding:.5em .75em;border-radius:.85em;background:var(--t);color:var(--ti);
  font-size:18px;line-height:1.25;font-weight:900;white-space:pre-line}
.open{display:inline-block;padding:12px 0 0;font-size:14px;font-weight:700;color:var(--quiet)}
.row{display:flex;align-items:center;gap:2px;margin-top:auto;padding-top:6px;font-size:14px;font-weight:700;color:var(--quiet)}
.teller{display:inline-flex;align-items:center;gap:8px;min-height:48px;margin-right:auto;min-width:0;text-decoration:none}
.teller img{flex:none;width:22px;height:22px;border-radius:50%}
.vote,.act{display:inline-flex;align-items:center;justify-content:center;border:0;background:none;color:inherit;font:inherit;cursor:pointer}
.vote{gap:5px;min-width:48px;min-height:48px;padding:0 4px}
.vote svg{width:21px;height:21px}
.act{flex-direction:column;gap:3px;min-width:56px;min-height:56px;font-size:12px;font-weight:800}
.act svg{width:27px;height:27px}

.big{padding:clamp(22px,4vw,38px);padding-bottom:10px;border-radius:28px;border:0}
.big .teller img{width:30px;height:30px}
.big .row{padding-top:18px;font-size:15px}
.kicker{margin-bottom:10px;font-size:15px;font-weight:700;color:var(--quiet)}
.setup{font-size:clamp(25px,4.2vw,40px);line-height:1.12;font-weight:900;letter-spacing:-.01em;text-wrap:balance}
.setup.long{font-size:clamp(21px,3vw,29px)}
.pill{display:inline-block;padding:.5em .75em;border-radius:.8em;background:var(--t);color:var(--ti);
  font-size:clamp(21px,3.2vw,31px);line-height:1.15;font-weight:900;transform:rotate(-2deg);transform-origin:left center;
  box-shadow:0 10px 24px rgba(0,0,0,.12)}
.pill.long{font-size:clamp(18px,2.4vw,24px);transform:none}
.hold{position:relative;margin-top:20px;min-height:44px}
.chat .hold{display:flex;flex-direction:column;gap:10px;margin-top:0}
.reveal{position:absolute;left:0;top:0;min-height:44px;padding:0 16px;border:0;border-radius:999px;background:var(--wash);color:inherit;
  font:inherit;font-size:15px;font-weight:800;cursor:pointer}
.pop{animation:pop .42s cubic-bezier(.3,1.5,.5,1)}
@keyframes pop{from{opacity:0;transform:scale(.5) rotate(-2deg)}}
.chat{display:flex;flex-direction:column;gap:10px}
.bubble{max-width:82%;padding:.5em .8em;border-radius:1em;font-size:clamp(20px,3vw,27px);line-height:1.15;font-weight:900}
.bubble.teller-says{align-self:flex-start;background:var(--t);color:var(--ti);border-bottom-left-radius:.3em}
.bubble.reply{align-self:flex-end;background:var(--card);color:var(--ink);border-bottom-right-radius:.3em}
.after{margin-top:22px;display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.stage{max-width:720px;margin:20px auto 0}

.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 14px;border-radius:999px;background:var(--card);
  border:1px solid var(--line);font-size:14px;font-weight:800;text-decoration:none}
.chip.go{background:var(--btn);color:var(--btn-ink);border-color:transparent}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.tile{display:flex;flex-direction:column;gap:3px;padding:16px;border-radius:18px;background:var(--card);border:1px solid var(--line);
  box-shadow:var(--shadow);text-decoration:none;font-size:16px;font-weight:800}
.tile b{font-size:26px;font-weight:400;line-height:1.2}
.tile small{font-size:13px;font-weight:700;color:var(--quiet)}
.season{display:flex;align-items:center;gap:14px;margin-top:28px;padding:16px 18px;border-radius:20px;background:var(--soft);
  text-decoration:none;font-size:17px;font-weight:800}
.season b{font-size:28px;font-weight:400}
.season small{display:block;font-size:14px;font-weight:700;color:var(--quiet)}
.season i{margin-left:auto;font-style:normal;color:var(--quiet)}
.people{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
.person{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;text-decoration:none;font-size:13px;font-weight:800}
.person img{width:100%;max-width:84px;height:auto;aspect-ratio:1;border-radius:50%;object-fit:cover}
.person small{display:none}
.who{display:flex;align-items:center;gap:18px;margin-top:20px;padding:22px;border-radius:28px}
.who img{flex:none;width:clamp(72px,14vw,112px);height:auto;aspect-ratio:1;border-radius:50%}
.who .lead{margin-top:8px;font-size:16px}
.seg{display:inline-flex;margin-top:22px;padding:4px;border-radius:999px;background:var(--wash)}
.seg a{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 16px;border-radius:999px;color:var(--quiet);
  font-size:15px;font-weight:800;text-decoration:none}
.seg a[aria-current]{background:var(--card);color:var(--ink);box-shadow:var(--shadow)}
.seg svg{width:20px;height:20px}
.pager{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;margin-top:22px}
.nums{order:3;flex-basis:100%;display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.nums a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;border-radius:999px;
  font-size:15px;font-weight:800;text-decoration:none;color:var(--quiet)}
.nums a[aria-current]{background:var(--wash);color:var(--ink)}

.promo{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin-top:56px;padding:22px;border-radius:24px;background:var(--soft)}
.promo img{width:60px;height:60px;border-radius:14px}
.promo div{flex:1 1 240px}
.promo strong{display:block;font-size:19px;font-weight:900}
.promo span{display:block;margin-top:4px;font-size:15px;line-height:1.4;font-weight:600;color:var(--quiet)}
.foot{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:26px;padding-bottom:max(36px,env(safe-area-inset-bottom));
  font-size:14px;font-weight:700;color:var(--quiet)}
.foot a{padding:6px 0;text-decoration:none}
.foot a:hover{text-decoration:underline}
.toast{position:fixed;left:50%;bottom:max(20px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:10;
  max-width:calc(100vw - 32px);padding:13px 20px;border-radius:999px;background:var(--btn);color:var(--btn-ink);
  font-size:15px;font-weight:800;white-space:nowrap;box-shadow:0 8px 30px rgba(0,0,0,.25)}
.toast a{margin-left:8px}

@media (min-width:720px){
  .people{gap:14px}
  .person{padding:22px 14px 18px;border-radius:22px;font-size:17px;background:var(--tb,color-mix(in srgb,var(--t) var(--mix),var(--card)))}
  .person small{display:block;font-size:13px;line-height:1.4;font-weight:600;color:var(--quiet)}
}
@media (min-width:900px){
  .bar nav{display:flex}
  .bar .btn{margin-left:0}
  .hero{grid-template-columns:5fr 6fr;gap:48px;margin-top:44px}
}
@media (prefers-reduced-motion:reduce){.pop{animation:none}}
`;

const NAV = [
  ["Joke of the Day", "/joke-of-the-day"],
  ["Top 10", "/top-10"],
  ["Dad Jokes", "/dad-jokes"],
  ["Knock-Knock Jokes", "/knock-knock-jokes"],
  ["Pickup Lines", "/pickup-lines"],
];

/**
 * The page every address is drawn in: the bar at the top, `body`, the "Get the app"
 * box and the links at the bottom.
 * `cta: false` leaves out the "Get the app" box.
 * `narrow: true` is for a page that is a short form or message, not a list.
 * `campaign` is the App Store campaign the buttons report (default `share_card`).
 * `largeImage: true` says `image` is a 1200 x 630 card (share-card.js), shown full width in link previews.
 * `title` and `description` are what a search result shows; `socialTitle` and `socialDescription`
 * are what a link preview shows, when that should differ (a joke's preview is the setup alone).
 * `jsonLd` is a list of schema.org objects (breadcrumbs, lists) for search engines.
 * `noindex: true` keeps the page out of search results (the "not found" page).
 *
 * Every page counts its own view, and taps on an App Store link or Share (see "Counting visits" in site.js).
 * The script here also runs the jokes: a tap on a big joke shows its punchline, Share
 * opens the share sheet (or copies the link), and the two faces say where voting happens.
 */
function page({ title, description, url, image, body, appArgument, cta = true, campaign, largeImage = false, narrow = false,
  socialTitle = title, socialDescription = description, jsonLd = [], noindex = false }) {
  const smartBanner = `app-id=${APP_STORE_ID}${appArgument ? `, app-argument=${appArgument}` : ""}`;
  const store = escapeHtml(appStoreUrl(campaign));
  const links = (list) => list.map(([name, path]) => `<a href="${path}">${name}</a>`).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="theme-color" content="#FFFAEB" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#171512" media="(prefers-color-scheme: dark)">
<meta name="apple-itunes-app" content="${escapeHtml(smartBanner)}">
<meta name="robots" content="${noindex ? "noindex" : "max-image-preview:large, max-snippet:-1"}">
${noindex ? "" : `<link rel="canonical" href="${escapeHtml(url)}">`}
<link rel="icon" href="/img/icon-180.png">
<link rel="apple-touch-icon" href="/img/icon-180.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Mr. Funny Jokes">
<meta property="og:title" content="${escapeHtml(socialTitle)}">
<meta property="og:description" content="${escapeHtml(socialDescription)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:image" content="${escapeHtml(image)}">
${largeImage ? `<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">` : `<meta name="twitter:card" content="summary">`}
<style>${STYLE}</style>
<noscript><style>.hidden{display:revert!important}.wait{visibility:visible}.reveal{display:none}</style></noscript>
${jsonLd.map((data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`).join("\n")}
</head>
<body>
${ICONS}
<header class="bar"><div class="wrap${narrow ? " narrow" : ""}">
${brand()}
${narrow ? "" : `<nav aria-label="Site">\n${links(NAV)}\n</nav>`}
<a class="btn" href="${store}">Get the app</a>
</div></header>
<main class="wrap${narrow ? " narrow" : ""}">
${body}
${cta ? `<aside class="promo">
<img src="/img/icon-180.png" alt="" width="60" height="60">
<div><strong>Get Mr. Funny Jokes for iPhone</strong>
<span>Vote on jokes, save your favorites and put the Joke of the Day on your Home Screen.</span></div>
<a class="btn big" href="${store}">Get the app</a>
</aside>` : ""}
<footer class="foot">
${links([["Home", "/"], ...NAV, ["Privacy", "/privacy"]])}
</footer>
</main>
<div class="toast" role="status" hidden></div>
<script>
(function () {
  var from = "";
  try { from = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
  function count(what) {
    if (!navigator.sendBeacon || navigator.webdriver) return;
    navigator.sendBeacon("/hit?e=" + what + "&p=" + encodeURIComponent(location.pathname) + "&r=" + encodeURIComponent(from));
  }
  count("view");

  var toast = document.querySelector(".toast"), timer;
  function say(html) {
    toast.innerHTML = html;
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(function () { toast.hidden = true; }, 4000);
  }
  function reveal(joke) {
    if (joke.dataset.done) return;
    joke.dataset.done = "1";
    var parts = joke.querySelectorAll(".js-punch");
    parts.forEach(function (el, i) {
      setTimeout(function () { el.classList.remove("wait"); el.classList.add("pop"); }, i * 550);
    });
    setTimeout(function () {
      joke.querySelectorAll(".js-after").forEach(function (el) { el.classList.remove("wait"); });
    }, parts.length * 550);
    var button = joke.querySelector(".js-reveal");
    if (button) button.remove();
  }
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target.closest) return;
    if (target.closest('a[href*="apps.apple.com"]')) return count("app");
    if (target.closest(".js-vote")) return say('Voting happens in the app. <a href="${store}">Get the app</a>');
    var share = target.closest(".js-share");
    if (share) {
      var link = share.dataset.url;
      if (navigator.share) {
        navigator.share({ title: share.dataset.title, url: link }).then(function () { count("share"); }, function () {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(link).then(function () { count("share"); say("Link copied"); }, function () { say(link); });
      } else {
        say(link);
      }
      return;
    }
    var joke = target.closest(".js-joke");
    if (joke && !target.closest("a")) reveal(joke);
  });
})();
</script>
</body>
</html>`;
}

function brand() {
  return `<a class="brand" href="/"><img src="/img/icon-180.png" alt="" width="36" height="36">Mr. Funny Jokes</a>`;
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

// ---------- A joke, drawn the way the app draws it ----------

/**
 * The Funny and Not funny faces with their counts. They can't be voted on here:
 * a tap says voting happens in the app.
 * @param {{funny?: number, notFunny?: number}} [counts] in place of the joke's own, for a Top 10 card
 */
function voteCounts(joke, { stacked = false, counts = {} } = {}) {
  const kind = stacked ? "act" : "vote";
  const face = (name, word, value) =>
    `<button class="${kind} js-vote" type="button" aria-label="${word}: ${compact(value)}">${icon(name)}<span>${compact(value)}</span></button>`;
  return `${face("funny", "Funny", counts.funny ?? joke.likes)}
${face("not", "Not funny", counts.notFunny ?? joke.dislikes)}`;
}

function tellerLink(theme) {
  const inside = `<img src="/img/small/${theme.image}" alt="" loading="lazy" width="30" height="30">${escapeHtml(theme.name)}`;
  return theme.path ? `<a class="teller" href="${theme.path}">${inside}</a>` : `<span class="teller">${inside}</span>`;
}

/**
 * A joke in a list, laid out like a card in the app's feed: the setup, and one row
 * with the teller on the left and the two vote counts on the right. A tap on the
 * setup opens the punchline in place (`<details>`, no script).
 *
 * @param {object} joke a catalog entry (has `id`)
 * @param {object} [options]
 * @param {string} [options.left] HTML for the left of the row in place of the teller (a character's page shows the joke type)
 * @param {number} [options.rank] its place in a Top 10
 * @param {{funny?: number, notFunny?: number}} [options.counts] see `voteCounts`
 */
function jokeCard(joke, options = {}) {
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { punchlineLines } = splitJoke(joke.text, joke.type);
  const href = `/j/${escapeHtml(joke.id)}`;
  const setup = escapeHtml(teaser(joke.text, joke.type));
  const text = punchlineLines.length
    ? `<details>
<summary>${setup}<span class="hint">Tap for the punchline</span></summary>
<p><span class="punch">${escapeHtml(punchlineLines.join("\n"))}</span></p>
<a class="open" href="${href}">Open this joke<span class="sr">: ${setup}</span> →</a>
</details>`
    : `<a class="solo" href="${href}">${setup}</a>`;
  return `<article class="card" style="${tint(theme)}">
${options.rank ? `<p class="rank">#${options.rank}</p>` : ""}
${text}
<div class="row">
${options.left || tellerLink(theme)}
${voteCounts(joke, options)}
</div>
</article>`;
}

/**
 * A joke as the main thing on a page, laid out like the app's Joke of the Day card
 * on a light tint of the teller's color: a small label, the setup in big type, the
 * punchline on a tap, then one row with the teller on the left and Funny, Not funny
 * and Share on the right.
 *
 * @param {object} [options]
 * @param {string} [options.label] a line over the joke, like "Joke of the Day"
 * @param {string} [options.heading] the setup's tag: "h1" on the joke's own page, "h2" elsewhere
 * @param {{name: string, path: string}[]} [options.links] chips shown once the punchline is out
 * @param {object|null} [options.next] the joke "Next joke" opens, shown with the chips
 */
function bigJoke(id, joke, options = {}) {
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { setup, punchline, isKnockKnock, setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const heading = options.heading || "h1";
  const hasPunchline = punchlineLines.length > 0;

  // The punchline and the chips keep their space while hidden, and the button sits on
  // top of the punchline's space, so the card is the same size before and after the tap
  const revealButton = hasPunchline ? `<button class="reveal js-reveal" type="button">Tap for the punchline</button>` : "";
  let jokeHtml;
  if (isKnockKnock) {
    const bubble = (line, hidden) => {
      const isReply = /^who['’]s there/i.test(line) || /who\?$/i.test(line);
      return `<div class="bubble ${isReply ? "reply" : "teller-says"}${hidden ? " wait js-punch" : ""}">${escapeHtml(line)}</div>`;
    };
    jokeHtml = `<div class="chat">
${setupLines.map((line) => bubble(line, false)).join("\n")}
${hasPunchline ? `<div class="hold">\n${punchlineLines.map((line) => bubble(line, true)).join("\n")}\n${revealButton}\n</div>` : ""}
</div>`;
  } else {
    jokeHtml = `<${heading} class="setup${setup.length > 90 ? " long" : ""}">${escapeHtml(setup)}</${heading}>
${punchline ? `<div class="hold"><div class="pill${punchline.length > 60 ? " long" : ""} wait js-punch">${escapeHtml(punchline)}</div>${revealButton}</div>` : ""}`;
  }

  // No chip for the teller: their picture and name are in the row below, as in the app
  const links = (options.links || []).filter((link) => link.path !== theme.path);
  const chips = [
    ...links.map((link) => `<a class="chip" href="${escapeHtml(link.path)}">${escapeHtml(link.name)}</a>`),
    options.next ? `<a class="chip go" href="/j/${escapeHtml(options.next.id)}">Next joke →</a>` : "",
  ].filter(Boolean);
  // Shown once the punchline is out, as in the app
  const after = chips.length
    ? `<div class="after js-after${hasPunchline ? " wait" : ""}">\n${chips.join("\n")}\n</div>`
    : "";
  const shareTitle = isKnockKnock ? setupLines.join(" ") : setup;

  return `<article class="card big tint js-joke" style="${tint(theme)}">
${options.label ? `<p class="kicker">${escapeHtml(options.label)}</p>` : ""}
${jokeHtml}
${after}
<div class="row">
${tellerLink(theme)}
${voteCounts(joke, { stacked: true })}
<button class="act js-share" type="button" data-url="${SITE}/j/${escapeHtml(id)}" data-title="${escapeHtml(shareTitle)}">${icon("share")}<span>Share</span></button>
</div>
</article>`;
}

/** schema.org breadcrumbs: Home, then each `[name, path]` */
function breadcrumbs(...trail) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [["Mr. Funny Jokes", "/"], ...trail].map(([name, path], index) => ({
      "@type": "ListItem", position: index + 1, name, item: `${SITE}${path}`,
    })),
  };
}

/** schema.org list of the jokes on a page, in order */
function jokeList(ids) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: ids.map((id, index) => ({ "@type": "ListItem", position: index + 1, url: `${SITE}/j/${id}` })),
  };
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
 * @param {{label?: string, title?: string, description?: string, url?: string, path?: string}} [options] for a page
 *   that shows a joke under another address, like the joke of the day
 */
function jokePage(id, joke, related = {}, options = {}) {
  related = { next: null, more: [], links: [], ...related };
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { setup, isKnockKnock, setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const jokeUrl = `${SITE}/j/${id}`;

  const more = related.more.length
    ? `<div class="head"><h2>More jokes</h2></div>
<div class="grid">
${related.more.map((other) => jokeCard(other)).join("\n")}
</div>`
    : "";
  const body = `<div class="stage">
${bigJoke(id, joke, { label: options.label, links: related.links, next: related.next })}
</div>
${more}`;

  // The link preview shows the setup only, so the punchline is still a surprise
  const title = isKnockKnock ? setupLines.join(" ") : setup;
  const tap = punchlineLines.length > 0 ? "Tap for the punchline. " : "";
  // A search result says more: every joke's page needs its own title and description,
  // or a search engine sees a thousand pages that look alike. Still no punchline.
  const type = TYPES.find((other) => other.id === typeOf(joke));
  const topics = related.links.filter((link) => link.path.startsWith("/jokes/")).map((link) => link.name);
  const description = `${teaser(joke.text, joke.type)} ${tap}A ${type.one} from ${theme.name}.${topics.length ? ` More like it: ${topics.join(", ")}.` : ""}`;
  return page({
    title: options.title ? `${options.title}: ${title}` : `${title} | Mr. Funny Jokes`,
    description: options.description || description,
    socialTitle: options.title ? `${options.title}: ${title}` : title,
    socialDescription: `${tap}A joke from ${theme.name} in Mr. Funny Jokes.`,
    jsonLd: [options.path
      ? breadcrumbs([options.title, options.path])
      : breadcrumbs([type.name, type.path], [title, `/j/${id}`])],
    url: options.url || jokeUrl,
    image: `${SITE}/card/${id}.png`,
    largeImage: true,
    body,
    appArgument: jokeUrl,
    campaign: options.campaign,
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
  page, brand, escapeHtml, typeOf, breadcrumbs, jokeList, jokeCard, bigJoke, compact, icon, tint, CHARACTERS, TYPES, TOPICS, SITE,
};
