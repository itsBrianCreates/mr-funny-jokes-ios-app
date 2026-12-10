/**
 * Check a batch of candidate jokes: format, and duplicates of jokes already in the
 * app or earlier in the batch. Writes the result onto each entry (`cid`, `problems`,
 * `check`) and changes nothing in Firestore.
 *
 * Usage:
 *   node pipeline/check-batch.js pipeline/batches/batch-01.json
 *   node pipeline/check-batch.js <batch> --catalog <export.json>   # skip the Firestore read
 *
 * Exact and reworded copies are marked "duplicate" and will not be imported.
 * "similar" means a person should look: the review page shows the two side by side.
 */

import { readFileSync, writeFileSync } from 'fs';
import { basename } from 'path';
import { initDb, fetchCatalog, splitText, problemsWith, findDuplicates } from './lib.js';

const args = process.argv.slice(2);
const catalogPath = args.includes('--catalog') ? args[args.indexOf('--catalog') + 1] : null;
const batchPath = args.find(arg => !arg.startsWith('--') && arg !== catalogPath);
if (!batchPath) {
  console.error('Usage: node pipeline/check-batch.js <batch.json> [--catalog <export.json>]');
  process.exit(1);
}

const batch = JSON.parse(readFileSync(batchPath, 'utf8'));
const catalog = catalogPath
  ? JSON.parse(readFileSync(catalogPath, 'utf8')).map(joke => ({ id: joke.id, ...splitText(joke.text || ''), type: joke.type }))
  : await fetchCatalog(initDb());

const prefix = basename(batchPath, '.json').replace(/^batch-/, 'b');
let nextNumber = Math.max(0, ...batch.map(joke => Number((joke.cid || '').split('-').pop()) || 0)) + 1;

// Imported jokes are in the catalog now; checking them again would flag them as their own duplicates.
const open = batch.filter(joke => joke.status !== 'imported');
const results = findDuplicates(open, catalog);
open.forEach((joke, index) => {
  if (!joke.cid) joke.cid = `${prefix}-${String(nextNumber++).padStart(4, '0')}`;
  joke.setup = (joke.setup || '').trim();
  joke.punchline = (joke.punchline || '').trim();
  joke.problems = problemsWith(joke);
  joke.check = results[index];
  if (!joke.status) joke.status = 'candidate';
});

writeFileSync(batchPath, JSON.stringify(batch, null, 1) + '\n');

const count = status => open.filter(joke => joke.check.status === status).length;
console.log(`${open.length} candidates checked against ${catalog.length} jokes in the app`);
console.log(`  ok: ${count('ok')}   similar (needs a look): ${count('similar')}   duplicate: ${count('duplicate')}`);
const broken = open.filter(joke => joke.problems.length > 0);
console.log(`  format problems: ${broken.length}`);
for (const joke of broken) console.log(`    ${joke.cid} "${joke.setup.replace(/\n/g, ' / ').slice(0, 40)}": ${joke.problems.join('; ')}`);
