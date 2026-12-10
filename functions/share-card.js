/**
 * The picture a joke link shows in Messages, WhatsApp, X and the like:
 * mrfunnyjokes.app/card/<jokeId>.png, 1200 x 630.
 *
 * The setup in big type on the teller's color, the teller in the corner, and
 * "Tap for the punchline" where the punchline would be: the picture never gives
 * the punchline away. Drawn as SVG and turned into a PNG by resvg.
 *
 * The type is Nunito (fonts/, SIL Open Font License), the Latin subset from the
 * @fontsource/nunito package converted from WOFF to TrueType. A character it
 * lacks, an emoji for one, is left out of the picture.
 *
 * Write one to disk to look at it (reads nothing, the joke is on the command line):
 *   node functions/share-card.js mr_potty "Why did the toilet paper roll down the hill?" out.png
 */

const fs = require("fs");
const path = require("path");
const { Resvg } = require("@resvg/resvg-js");
const { splitJoke, teaser, CHARACTERS } = require("./joke-page");

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 64;

const FONT_OPTIONS = {
  font: {
    fontFiles: ["Nunito-Black-latin.ttf", "Nunito-ExtraBold-latin.ttf"].map((file) => path.join(__dirname, "fonts", file)),
    loadSystemFonts: false,
    defaultFontFamily: "Nunito",
  },
};
const HEAVY = 900;
const BOLD = 800;

// Where the joke goes: left of the teller's face, between the name and the pill
const TEXT_TOP = 132;
const TEXT_WIDTH = 720;
const TEXT_HEIGHT = 300;
const LINE_HEIGHT = 1.12;
/** Tried largest first; a long joke ends up at the smallest */
const SIZES = [96, 86, 76, 68, 60, 53, 47, 42, 37, 33];

const FACE_SIZE = 430;

function escapeXml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Drops what the font can't draw: emoji and their joiners */
function drawable(text) {
  return String(text)
    .replace(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{21FF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE00}-\u{FE0F}\u{200D}]/gu, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// ---------- Measuring and wrapping ----------

/** Widths at 100px, kept between requests: jokes share most of their words */
const measured = new Map();

function widthAt100(text, weight) {
  const key = `${weight}:${text}`;
  if (!measured.has(key)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text font-family="Nunito" font-weight="${weight}" font-size="100">${escapeXml(text)}</text></svg>`;
    const box = new Resvg(svg, FONT_OPTIONS).getBBox();
    if (measured.size > 20000) measured.clear();
    measured.set(key, box ? box.width : 0);
  }
  return measured.get(key);
}

function spaceAt100(weight) {
  return widthAt100("n n", weight) - 2 * widthAt100("n", weight);
}

/** Breaks each given line into lines no wider than `maxWidth`. Null when a single word is too wide */
function wrap(lines, size, maxWidth, weight = HEAVY) {
  const scale = size / 100;
  const space = spaceAt100(weight) * scale;
  const wrapped = [];
  for (const line of lines) {
    let current = "";
    let currentWidth = 0;
    for (const word of line.split(" ").filter(Boolean)) {
      const wordWidth = widthAt100(word, weight) * scale;
      if (wordWidth > maxWidth) return null;
      if (current && currentWidth + space + wordWidth > maxWidth) {
        wrapped.push(current);
        current = word;
        currentWidth = wordWidth;
      } else {
        currentWidth += (current ? space : 0) + wordWidth;
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current) wrapped.push(current);
  }
  return wrapped;
}

/** The largest size at which the joke fits its box */
function fit(lines) {
  for (const size of SIZES) {
    const wrapped = wrap(lines, size, TEXT_WIDTH);
    if (wrapped && wrapped.length * size * LINE_HEIGHT <= TEXT_HEIGHT) return { size, lines: wrapped };
  }
  // Longer than any joke in the catalog: the smallest size, cut to what fits
  const size = SIZES[SIZES.length - 1];
  const wrapped = wrap(lines, size, TEXT_WIDTH) || lines;
  const rows = Math.floor(TEXT_HEIGHT / (size * LINE_HEIGHT));
  const cut = wrapped.slice(0, rows);
  if (wrapped.length > rows) cut[rows - 1] = `${cut[rows - 1].replace(/[.,;:!?]*$/, "")}…`;
  return { size, lines: cut };
}

// ---------- Drawing ----------

const faces = new Map();

function faceData(image) {
  if (!faces.has(image)) {
    // A deployed function has only its own folder, so faces/ holds copies of the
    // photos in hosting/public/img. Copy a photo there again when it changes.
    const file = path.join(__dirname, "faces", image);
    faces.set(image, fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}` : null);
  }
  return faces.get(image);
}

/**
 * @param {{text: string, type: string, character?: string}} joke
 * @returns {string} the card as SVG
 */
function cardSvg(joke) {
  const theme = CHARACTERS[joke.character] || CHARACTERS.mr_funny;
  const { isKnockKnock, setupLines, punchlineLines } = splitJoke(joke.text, joke.type);
  const source = isKnockKnock ? setupLines : [teaser(joke.text, joke.type)];
  const { size, lines } = fit(source.map(drawable).filter(Boolean));

  const lineHeight = size * LINE_HEIGHT;
  const text = lines.map((line, index) =>
    `<text x="${MARGIN}" y="${(TEXT_TOP + size * 0.82 + index * lineHeight).toFixed(1)}" font-size="${size}" font-weight="${HEAVY}" fill="${theme.ink}">${escapeXml(line)}</text>`
  ).join("\n");

  let pill = "";
  if (punchlineLines.length > 0) {
    const label = "Tap for the punchline";
    const labelSize = 36;
    const labelWidth = widthAt100(label, HEAVY) * labelSize / 100;
    const top = TEXT_TOP + lines.length * lineHeight + 26;
    const height = 74;
    pill = `<g transform="rotate(-2 ${MARGIN} ${top + height / 2})">
<rect x="${MARGIN}" y="${top.toFixed(1)}" width="${(labelWidth + 56).toFixed(1)}" height="${height}" rx="26" fill="#000" opacity="0.14" transform="translate(0 8)"/>
<rect x="${MARGIN}" y="${top.toFixed(1)}" width="${(labelWidth + 56).toFixed(1)}" height="${height}" rx="26" fill="${theme.pill}"/>
<text x="${MARGIN + 28}" y="${(top + height / 2 + labelSize * 0.34).toFixed(1)}" font-size="${labelSize}" font-weight="${HEAVY}" fill="${theme.pillInk}">${label}</text>
</g>`;
  }

  const face = faceData(theme.image);
  const faceX = WIDTH - FACE_SIZE + 24;
  const faceY = HEIGHT - FACE_SIZE;
  const picture = face
    ? `<g mask="url(#fadeTop)"><g mask="url(#fadeLeft)">
<image href="${face}" x="${faceX}" y="${faceY}" width="${FACE_SIZE}" height="${FACE_SIZE}" preserveAspectRatio="xMidYMid slice"/>
</g></g>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="Nunito">
<defs>
<linearGradient id="left" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#000"/><stop offset="0.24" stop-color="#fff"/></linearGradient>
<linearGradient id="top" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="0.18" stop-color="#fff"/></linearGradient>
<mask id="fadeLeft" maskUnits="userSpaceOnUse" x="${faceX}" y="${faceY}" width="${FACE_SIZE}" height="${FACE_SIZE}"><rect x="${faceX}" y="${faceY}" width="${FACE_SIZE}" height="${FACE_SIZE}" fill="url(#left)"/></mask>
<mask id="fadeTop" maskUnits="userSpaceOnUse" x="${faceX}" y="${faceY}" width="${FACE_SIZE}" height="${FACE_SIZE}"><rect x="${faceX}" y="${faceY}" width="${FACE_SIZE}" height="${FACE_SIZE}" fill="url(#top)"/></mask>
</defs>
<rect width="${WIDTH}" height="${HEIGHT}" fill="${theme.bg}"/>
${picture}
<text x="${MARGIN}" y="92" font-size="34" font-weight="${BOLD}" fill="${theme.ink}">${escapeXml(theme.name)}</text>
${text}
${pill}
<text x="${MARGIN}" y="${HEIGHT - 44}" font-size="30" font-weight="${BOLD}" fill="${theme.ink}" opacity="0.85">mrfunnyjokes.app</text>
</svg>`;
}

/** @returns {Buffer} the card as a PNG */
function cardPng(joke) {
  return new Resvg(cardSvg(joke), FONT_OPTIONS).render().asPng();
}

/** `/card/<jokeId>.png` */
function cardIdFromPath(requestPath) {
  const match = /^\/card\/([A-Za-z0-9_-]{6,64})\.png$/.exec(requestPath);
  return match ? match[1] : null;
}

module.exports = { cardPng, cardSvg, cardIdFromPath, fit, WIDTH, HEIGHT };

if (require.main === module) {
  const [character, text, out] = process.argv.slice(2);
  if (!character || !text || !out) {
    console.error('Usage: node functions/share-card.js <character> "<setup>\\n\\n<punchline>" <out.png>');
    process.exit(1);
  }
  const jokeText = text.replace(/\\n/g, "\n");
  fs.writeFileSync(out, cardPng({ character, text: jokeText, type: /^knock/i.test(jokeText) ? "knock_knock" : "dad_joke" }));
  console.log(`Wrote ${out}`);
}
