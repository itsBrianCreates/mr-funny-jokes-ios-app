/**
 * Build the review page for a batch: one HTML file that opens in any browser.
 *
 * Usage:
 *   node pipeline/build-review.js pipeline/batches/batch-01.json
 *
 * Every joke starts as Not reviewed, with a Keep and a Skip button; pressing the lit
 * one again puts the joke back to Not reviewed. Jokes already imported, duplicates and
 * jokes with format problems are left off. Choices are remembered in the browser.
 * "Save decisions" downloads <batch>.decisions.json, which lists only the jokes that
 * were decided; apply it with apply-review.js. Nothing here writes to Firestore.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { basename, dirname, join } from 'path';

const batchPath = process.argv.slice(2).find(arg => arg.endsWith('.json'));
if (!batchPath) {
  console.error('Usage: node pipeline/build-review.js <batch.json>');
  process.exit(1);
}

const name = basename(batchPath, '.json');
const batch = JSON.parse(readFileSync(batchPath, 'utf8'));
const jokes = batch
  .filter(joke => joke.status !== 'imported' && joke.check?.status !== 'duplicate' && !(joke.problems?.length))
  .map(joke => ({
    ...joke,
    similar: joke.check?.status === 'similar' ? joke.check.match : null,
    state: joke.status === 'approved' ? 'keep' : joke.status === 'rejected' ? 'skip' : 'none'
  }));

const TELLERS = { mr_funny: 'Mr. Funny', mr_potty: 'Mr. Potty', mr_bad: 'Mr. Bad', mr_love: 'Mr. Love', mr_sad: 'Mr. Sad' };
const TYPES = { dad_joke: 'dad jokes', knock_knock: 'knock-knock jokes', pickup_line: 'pickup lines' };
const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = text => text.replace(/\n/g, ' / ');

// The jokes are written into the page itself, so they show even where scripts are
// blocked (a file preview, for one). The script only records Keep and Skip.
const groups = {};
for (const joke of jokes) (groups[`${joke.character}|${joke.type}`] ||= []).push(joke);
const rows = Object.entries(groups).map(([key, group]) => {
  const [character, type] = key.split('|');
  group.sort((x, y) => (y.score ?? 0) - (x.score ?? 0));
  const items = group.map(joke => {
    const meta = [joke.score == null ? null : `Score ${joke.score.toFixed(1)}`, joke.source, joke.tags.join(', '), joke.note].filter(Boolean).join(' · ');
    const similar = joke.similar
      ? `<div class="similar">Similar to ${joke.similar.where === 'catalog' ? 'a joke in the app' : 'another joke in this batch'}: ${escapeHtml(oneLine(joke.similar.setup))} — ${escapeHtml(oneLine(joke.similar.punchline))}</div>`
      : '';
    return `<div class="joke" data-cid="${joke.cid}" data-state="${joke.state}"${joke.similar ? ' data-similar="1"' : ''}>` +
      `<div class="text"><div>${escapeHtml(joke.setup)}</div><div class="punch">${escapeHtml(joke.punchline)}</div>` +
      `<div class="meta">${escapeHtml(meta)}</div>${similar}</div>` +
      `<div class="choice"><button data-set="keep" aria-pressed="${joke.state === 'keep'}">Keep</button>` +
      `<button data-set="skip" aria-pressed="${joke.state === 'skip'}">Skip</button></div></div>`;
  }).join('\n');
  return `<section><h2>${TELLERS[character]}, ${TYPES[type]} (${group.length})</h2>\n${items}</section>`;
}).join('\n');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review ${name}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f5f2; --card: #fff; --text: #1c1b19; --quiet: #6b6963; --line: #e3e1db; --keep: #1f7a4d; --on-keep: #fff; --skip: #6b6963; --on-skip: #fff; --faded: #a8a59d; --warn: #9a5b00; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151514; --card: #201f1d; --text: #f1efe9; --quiet: #a09d95; --line: #33312d; --keep: #5fcf95; --on-keep: #10130f; --skip: #8c8981; --on-skip: #151514; --faded: #6f6c65; --warn: #e2a84b; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.45 -apple-system, system-ui, sans-serif; }
  header { position: sticky; top: 0; z-index: 2; background: var(--bg); border-bottom: 1px solid var(--line); padding: 12px 16px; }
  .bar { max-width: 760px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
  h1 { font-size: 17px; margin: 0; flex: 1 1 auto; }
  #tally { color: var(--quiet); font-size: 14px; font-variant-numeric: tabular-nums; flex: 1 1 100%; }
  button, select { font: inherit; font-size: 14px; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--text); min-height: 44px; cursor: pointer; }
  button.primary { background: var(--keep); border-color: var(--keep); color: var(--on-keep); font-weight: 600; }
  main { max-width: 760px; margin: 0 auto; padding: 8px 16px 80px; }
  h2 { font-size: 14px; color: var(--quiet); font-weight: 600; margin: 24px 0 8px; }
  .joke { display: flex; gap: 12px; align-items: flex-start; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; margin: 0 0 8px; }
  .joke[data-state="keep"] { border-color: var(--keep); }
  .joke[data-state="skip"] { background: transparent; }
  .joke[data-state="skip"] .text { color: var(--faded); }
  .text { flex: 1; min-width: 0; white-space: pre-line; overflow-wrap: anywhere; }
  .punch { font-weight: 600; margin-top: 4px; }
  .meta { color: var(--quiet); font-size: 13px; margin-top: 6px; white-space: normal; }
  .similar { color: var(--warn); font-size: 13px; margin-top: 6px; white-space: normal; }
  .choice { display: flex; gap: 6px; flex: 0 0 auto; }
  .choice button { min-width: 60px; font-weight: 600; }
  .choice button[data-set="keep"][aria-pressed="true"] { background: var(--keep); border-color: var(--keep); color: var(--on-keep); }
  .choice button[data-set="skip"][aria-pressed="true"] { background: var(--skip); border-color: var(--skip); color: var(--on-skip); }
  @media (max-width: 480px) { .choice { flex-direction: column; } }
  .hidden { display: none; }
  #saved { background: var(--card); border: 1px solid var(--keep); border-radius: 12px; padding: 12px 14px; margin: 12px 0 0; }
</style>
</head>
<body>
<header><div class="bar">
  <h1>${name}</h1>
  <select id="filter" aria-label="Show">
    <option value="none">Not reviewed</option>
    <option value="all">All</option>
    <option value="keep">Keep</option>
    <option value="skip">Skip</option>
    <option value="similar">Similar to an existing joke</option>
  </select>
  <button class="primary" id="save">Save decisions</button>
  <span id="tally">${jokes.length} jokes</span>
</div></header>
<main id="list">
<p id="saved" class="hidden"></p>
${rows}
</main>
<script>
const NAME = ${JSON.stringify(name)};
const KEY = 'review-states-' + NAME;
const list = document.getElementById('list');
const rowsOnPage = [...list.querySelectorAll('.joke')];
// Storage is refused in some previews; the page still works, it just won't remember.
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (error) {}
const state = {};
for (const row of rowsOnPage) state[row.dataset.cid] = saved[row.dataset.cid] || row.dataset.state;

const filter = document.getElementById('filter');
// The list only re-filters when the filter changes, so a joke stays where it is
// when you decide on it instead of vanishing from under your finger.
function applyFilter() {
  for (const row of rowsOnPage) {
    const now = state[row.dataset.cid];
    const show = filter.value === 'all' || filter.value === now || (filter.value === 'similar' && row.dataset.similar);
    row.classList.toggle('hidden', !show);
  }
  for (const section of list.querySelectorAll('section')) {
    section.classList.toggle('hidden', !section.querySelector('.joke:not(.hidden)'));
  }
}
function paint() {
  const count = { keep: 0, skip: 0, none: 0 };
  for (const row of rowsOnPage) {
    const now = state[row.dataset.cid];
    count[now]++;
    row.dataset.state = now;
    for (const button of row.querySelectorAll('button')) button.setAttribute('aria-pressed', button.dataset.set === now);
  }
  document.getElementById('tally').textContent = count.none + ' not reviewed · ' + count.keep + ' keep · ' + count.skip + ' skip';
}
filter.addEventListener('change', () => { applyFilter(); window.scrollTo(0, 0); });
list.addEventListener('click', event => {
  const button = event.target.closest('.choice button');
  if (!button) return;
  const cid = button.closest('.joke').dataset.cid;
  state[cid] = state[cid] === button.dataset.set ? 'none' : button.dataset.set;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) {}
  paint();
});
paint();
applyFilter();

document.getElementById('save').addEventListener('click', () => {
  const cids = rowsOnPage.map(row => row.dataset.cid);
  const approved = cids.filter(cid => state[cid] === 'keep');
  const rejected = cids.filter(cid => state[cid] === 'skip');
  const text = JSON.stringify({ batch: NAME, approved, rejected }, null, 1);
  const note = document.getElementById('saved');
  note.classList.remove('hidden');
  try {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = NAME + '.decisions.json';
    document.body.append(link);
    link.click();
    link.remove();
    note.textContent = 'Saved ' + NAME + '.decisions.json to your Downloads folder: ' + approved.length + ' keep, ' + rejected.length + ' skip. Jokes not reviewed are left as they are.';
  } catch (error) {
    note.textContent = 'This window cannot save files. Open the page in Safari or Chrome and press Save decisions there.';
  }
  window.scrollTo(0, 0);
});
</script>
</body>
</html>
`;

const outDir = join(dirname(batchPath), '..', 'review');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, `${name}.html`);
writeFileSync(outPath, html);
const count = state => jokes.filter(joke => joke.state === state).length;
console.log(`${jokes.length} jokes on the page: ${count('none')} not reviewed, ${count('keep')} keep, ${count('skip')} skip`);
console.log(outPath);
