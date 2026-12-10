# Firebase Migration Scripts

Scripts for managing the Mr Funny Jokes Firestore database.

## Setup

1. Go to [Firebase Console](https://console.firebase.google.com/) > Your Project > Project Settings > Service Accounts
2. Click "Generate new private key"
3. Save the downloaded JSON file as `scripts/serviceAccountKey.json`

**Note:** Never commit `serviceAccountKey.json` to git - it's already in `.gitignore`

## Available Scripts

### Full Migration
```bash
cd scripts
npm run migrate
```

Migrates all category-based joke IDs (bad_001, dad_001, etc.) to auto-generated Firestore IDs.

### Backup Only
```bash
npm run backup
```

Creates a JSON backup of all jokes without making any changes.

### Verify Only
```bash
npm run verify
```

Shows current state of the collection without making changes.

### Dry Run
```bash
node migrate-joke-ids.js --dry-run
```

Simulates the full migration without making any actual changes.

### Remove Duplicate Jokes
```bash
node remove-duplicate-jokes.js            # Dry run: prints what it would do
node remove-duplicate-jokes.js --apply    # Backs up, then merges and deletes
```

Merges each group of duplicate jokes listed in the script into one copy: keeps a starter joke if the group has one, otherwise the most-rated copy. It moves rating events onto the kept copy, adds the other copies' likes and ratings to it, merges tags, bumps `updated_at`, and deletes the rest. The backup goes to `jokes-backup-duplicates-<timestamp>.json`. Safe to run again: groups already down to one copy are skipped.

## What the Migration Does

1. **Backup**: Creates a timestamped JSON backup of all jokes
2. **Create**: Creates new documents with auto-generated Firestore IDs
3. **Add Fields**:
   - `migrated_from`: Original document ID (for reference)
   - `updated_at`: Migration timestamp
4. **Fix**: Corrects the skeleton joke categorization (mr_bad -> mr_funny)
5. **Verify**: Confirms all new documents were created correctly
6. **Delete**: Removes old category-based documents
7. **Log**: Saves a migration log with old->new ID mappings

## Safety Features

- Always creates backup before any modifications
- Verifies document counts before and after
- Uses batched operations for data integrity
- Provides dry-run mode for testing
- Detailed logging throughout the process

## Adding Jokes in Bulk (`pipeline/`)

Large batches go through a staging file and a review page before anything is written to Firestore.

1. **Collect** candidates into `pipeline/batches/batch-NN.json` (a JSON array; the fields are listed at the top of `pipeline/lib.js`). Classic jokes are ones in wide circulation, seen on several pages; nothing a named comedian wrote.
2. **Check** format and duplicates against the live catalog:
   ```bash
   node pipeline/check-batch.js pipeline/batches/batch-01.json
   ```
   Exact and reworded copies are marked `duplicate` and dropped. `similar` ones are shown beside the existing joke on the review page.
3. **Score** each joke 1 to 5 (`score`, merged from the judges' files by `pipeline/merge-scores.js`). Jokes that clear the line can be marked `approved` and imported straight away; the rest wait for review.
4. **Review**: build the page and open it. Every joke starts as Not reviewed with a Keep and a Skip button, and the list shows only the ones not yet reviewed. Save decisions records only the jokes that were decided.
   ```bash
   node pipeline/build-review.js pipeline/batches/batch-01.json
   node pipeline/apply-review.js pipeline/batches/batch-01.json ~/Downloads/batch-01.decisions.json
   ```
5. **Import** the approved jokes. Each is marked `imported` with its document ID, so a second run adds nothing.
   ```bash
   node add-jokes.js --file pipeline/batches/batch-01.json --dry-run
   node add-jokes.js --file pipeline/batches/batch-01.json
   ```
