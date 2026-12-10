/**
 * Merge judges' scores into a batch. Each judge file is { "<cid>": { s: 1-5, note?, dup?, fix? } }.
 *
 * Usage:
 *   node pipeline/merge-scores.js pipeline/batches/batch-01.json judge-a.json judge-b.json judge-c.json
 *
 * Writes onto each joke:
 *   scores  one number per judge, in the order given
 *   score   their average, capped at 2.5 if any judge gave a 1 (one judge finding it
 *           broken, unsafe or someone's own material outweighs two who liked it)
 *   note    the judges' notes, joined
 *   fix     a judge's suggested rewording, left for a person to apply
 * A joke two judges call a reworded copy of another joke in the batch is capped at 2.
 */

import { readFileSync, writeFileSync } from 'fs';

const [batchPath, ...judgePaths] = process.argv.slice(2);
if (!batchPath || judgePaths.length === 0) {
  console.error('Usage: node pipeline/merge-scores.js <batch.json> <judge.json>...');
  process.exit(1);
}

const batch = JSON.parse(readFileSync(batchPath, 'utf8'));
const judges = judgePaths.map(path => JSON.parse(readFileSync(path, 'utf8')));

let scored = 0;
for (const joke of batch) {
  const verdicts = judges.map(judge => judge[joke.cid]).filter(Boolean);
  if (verdicts.length === 0) continue;
  scored++;
  joke.scores = verdicts.map(verdict => verdict.s);
  let score = joke.scores.reduce((sum, s) => sum + s, 0) / joke.scores.length;
  if (joke.scores.includes(1)) score = Math.min(score, 2.5);
  const dups = verdicts.map(verdict => verdict.dup).filter(Boolean);
  if (dups.length >= 2) score = Math.min(score, 2);
  joke.score = Math.round(score * 10) / 10;
  const notes = verdicts.map(verdict => verdict.note).filter(Boolean);
  if (dups.length > 0) notes.push(`same gag as ${[...new Set(dups)].join(', ')}`);
  joke.note = notes.join('; ');
  const fix = verdicts.map(verdict => verdict.fix).find(Boolean);
  if (fix) joke.fix = fix;
}

writeFileSync(batchPath, JSON.stringify(batch, null, 1) + '\n');
console.log(`${scored} jokes scored by ${judges.length} judge(s)`);
for (const line of [4.5, 4, 3.5, 3]) {
  console.log(`  ${line} or better: ${batch.filter(joke => joke.check?.status !== 'duplicate' && (joke.score ?? 0) >= line).length}`);
}
