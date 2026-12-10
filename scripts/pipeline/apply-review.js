/**
 * Record review decisions on a batch: each joke becomes "approved" or "rejected".
 * Only approved jokes are imported by add-jokes.js. Changes nothing in Firestore.
 *
 * Usage:
 *   node pipeline/apply-review.js pipeline/batches/batch-01.json ~/Downloads/batch-01.decisions.json
 */

import { readFileSync, writeFileSync } from 'fs';

const [batchPath, decisionsPath] = process.argv.slice(2);
if (!batchPath || !decisionsPath) {
  console.error('Usage: node pipeline/apply-review.js <batch.json> <decisions.json>');
  process.exit(1);
}

const batch = JSON.parse(readFileSync(batchPath, 'utf8'));
const decisions = JSON.parse(readFileSync(decisionsPath, 'utf8'));
const approved = new Set(decisions.approved);
const rejected = new Set(decisions.rejected);

let approvedCount = 0;
let rejectedCount = 0;
for (const joke of batch) {
  if (joke.status === 'imported') continue;
  // A duplicate or a joke with format problems is never on the review page, so it can't be approved.
  if (approved.has(joke.cid) && joke.check?.status !== 'duplicate' && !(joke.problems?.length)) {
    joke.status = 'approved';
    approvedCount++;
  } else if (rejected.has(joke.cid)) {
    joke.status = 'rejected';
    rejectedCount++;
  }
}

writeFileSync(batchPath, JSON.stringify(batch, null, 1) + '\n');
console.log(`${approvedCount} approved, ${rejectedCount} rejected, ${batch.filter(joke => joke.status === 'candidate').length} not decided`);
