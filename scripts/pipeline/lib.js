/**
 * Shared pieces of the joke pipeline: batch files, validation and the duplicate check.
 *
 * A batch is a JSON array in scripts/pipeline/batches/. Each entry:
 *   cid        stable id inside the batch ("b01-0007"), given by check-batch.js
 *   character, type, tags, setup, punchline   as in add-jokes.js
 *   source     "classic" (found in circulation) or "original" (written for the app)
 *   found_at   pages a classic joke was seen on
 *   scores     { judge: 1-5, ... } and `score`, their average
 *   check      { status: "ok" | "duplicate" | "similar", match } from check-batch.js
 *   status     "candidate" -> "approved" | "rejected" -> "imported" (with `id`)
 */

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const VALID_CHARACTERS = ['mr_funny', 'mr_potty', 'mr_bad', 'mr_love', 'mr_sad'];
export const VALID_TYPES = ['dad_joke', 'knock_knock', 'pickup_line'];
export const VALID_TAGS = ['animals', 'food', 'work', 'school', 'sports', 'music', 'technology', 'science', 'health',
  'weather', 'nature', 'holidays', 'halloween', 'thanksgiving', 'christmas', 'family', 'travel', 'romantic', 'movies',
  'wordplay', 'religious'];

export function initDb() {
  const keyPath = join(__dirname, '..', 'serviceAccountKey.json');
  if (existsSync(keyPath)) {
    initializeApp({ credential: cert(JSON.parse(readFileSync(keyPath, 'utf8'))) });
  } else {
    initializeApp({ projectId: 'mr-funny-jokes' });
  }
  return getFirestore();
}

/** Every joke in Firestore as { id, setup, punchline, character, type }. */
export async function fetchCatalog(db) {
  const snapshot = await db.collection('jokes').get();
  return snapshot.docs.map(doc => ({ id: doc.id, ...splitText(doc.data().text || ''), character: doc.data().character, type: doc.data().type }));
}

/** Stored text is setup, blank line, punchline. */
export function splitText(text) {
  const parts = text.split(/\n\s*\n/);
  return { setup: (parts[0] || '').trim(), punchline: parts.slice(1).join('\n').trim() };
}

/** Problems that would make add-jokes.js refuse the joke, or the app show it wrong. */
export function problemsWith(joke) {
  const problems = [];
  const setup = (joke.setup || '').trim();
  const punchline = (joke.punchline || '').trim();
  if (!setup || !punchline) problems.push('needs both a setup and a punchline');
  if (/\n\s*\n/.test(setup) || /\n\s*\n/.test(punchline)) problems.push('blank line inside setup or punchline');
  if (!VALID_CHARACTERS.includes(joke.character)) problems.push(`unknown character "${joke.character}"`);
  if (!VALID_TYPES.includes(joke.type)) problems.push(`unknown type "${joke.type}"`);
  const tags = joke.tags || [];
  if (tags.length < 1 || tags.length > 3 || tags.some(tag => !VALID_TAGS.includes(tag))) problems.push('needs 1-3 valid tags');
  if (joke.type === 'knock_knock') {
    const lines = setup.split('\n');
    if (lines.length !== 3 || lines[0] !== 'Knock, knock.' || lines[1] !== "Who's there?") {
      problems.push('knock-knock setup must be "Knock, knock." / "Who\'s there?" / the name');
    } else {
      // The name line ends with a period ("Lettuce."); a name that is initials keeps its own ("I.P.")
      const who = punchline.split('\n')[0].toLowerCase();
      const names = [lines[2], lines[2].replace(/[.!]$/, '')].map(name => name.toLowerCase());
      if (!names.some(name => who.startsWith(`${name} who?`))) problems.push('punchline must start with "<name> who?"');
      if (punchline.split('\n').length < 2) problems.push('knock-knock punchline needs the answer on a second line');
    }
  }
  return problems;
}

// --- Duplicate check ---------------------------------------------------------
// Identical text is a duplicate. A reworded copy is caught by comparing the words
// that carry the joke: the same punchline on a similar setup, or mostly the same
// words overall. Two different jokes can share a one-word punchline ("Trunks!"),
// so a shared punchline alone is never enough.

const STOPWORDS = new Set(('a an the and or but if so to of in on at for from with by as is are was were be been am do does did ' +
  'it its this that these those i you he she we they me my your his her our their what why how when where who whom which ' +
  'because have has had not no can could would should will just get got go went say said says call called one out up into ' +
  'about than then there here im its dont didnt doesnt cant youre hes shes theyre knock whos').split(' '));

export function normalize(text) {
  return text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function stem(word) {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function words(text) {
  return new Set(normalize(text).split(' ').filter(word => word && !STOPWORDS.has(word)).map(stem));
}

function overlap(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

function fingerprint(joke) {
  const isKnock = joke.type === 'knock_knock' || /^knock,? knock/i.test(joke.setup);
  const setupLines = joke.setup.split('\n');
  const answer = isKnock ? joke.punchline.split('\n').slice(1).join(' ') : joke.punchline;
  return {
    isKnock,
    full: normalize(`${joke.setup} ${joke.punchline}`),
    name: isKnock ? normalize(setupLines[setupLines.length - 1]) : '',
    setupWords: words(joke.setup),
    answerNorm: normalize(answer),
    answerWords: words(answer),
    allWords: words(`${joke.setup} ${joke.punchline}`)
  };
}

/** "duplicate", "similar" (a person should look) or null. */
function compare(a, b) {
  if (a.full === b.full) return 'duplicate';
  if (a.isKnock !== b.isKnock) return null;
  if (a.isKnock) {
    if (a.name !== b.name) return overlap(a.answerWords, b.answerWords) >= 0.75 ? 'similar' : null;
    if (a.answerNorm === b.answerNorm) return 'duplicate';
    const answers = overlap(a.answerWords, b.answerWords);
    return answers >= 0.6 ? 'duplicate' : answers >= 0.25 ? 'similar' : null;
  }
  const setups = overlap(a.setupWords, b.setupWords);
  const all = overlap(a.allWords, b.allWords);
  if (a.answerNorm === b.answerNorm) {
    if (setups >= 0.5) return 'duplicate';
    if (setups >= 0.2) return 'similar';
  }
  if (all >= 0.8) return 'duplicate';
  if (all >= 0.55) return 'similar';
  if (overlap(a.answerWords, b.answerWords) >= 0.6 && setups >= 0.4) return 'similar';
  return null;
}

/**
 * Checks each candidate against the catalog and against the candidates before it.
 * Returns one { status, match } per candidate; `match` is the joke it collides with.
 */
export function findDuplicates(candidates, catalog) {
  const known = catalog.map(joke => ({ joke, print: fingerprint(joke), where: 'catalog' }));
  return candidates.map(candidate => {
    const print = fingerprint(candidate);
    let result = { status: 'ok' };
    for (const other of known) {
      const verdict = compare(print, other.print);
      if (!verdict) continue;
      const match = { where: other.where, id: other.joke.id || other.joke.cid, setup: other.joke.setup, punchline: other.joke.punchline };
      if (verdict === 'duplicate') { result = { status: 'duplicate', match }; break; }
      if (result.status === 'ok') result = { status: 'similar', match };
    }
    known.push({ joke: candidate, print, where: 'batch' });
    return result;
  });
}
