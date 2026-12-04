/**
 * The joke catalog as one file.
 *
 * The app keeps every joke on the device. Reading them one Firestore document at a
 * time costs a read per joke for every new install and every weekly refresh. Here the
 * whole `jokes` collection is written out once a day as a single gzipped JSON file,
 * which the app downloads from `https://mrfunnyjokes.app/catalog/jokes.json`.
 *
 * - `publishCatalog` reads every joke, builds the file and stores it in Firestore
 *   (`catalog_files/current`, the bytes split over `catalog_files/current/chunks/<n>`
 *   because a document holds 1 MiB at most). No Storage bucket is needed.
 * - `createHandler` serves the stored file. Firebase Hosting's CDN sits in front of it,
 *   so most downloads never reach the function; one that does costs a read per chunk
 *   plus one, not one per joke.
 * - The file carries `cursor`, the newest `updated_at` in it. After a download the app
 *   asks Firestore only for jokes whose `updated_at` is later, so jokes added since the
 *   last rebuild still arrive.
 *
 * The app goes back to reading the collection when the file is missing, unreadable,
 * more than 8 days old, or holds under half the jokes the device already has.
 *
 * Preview against production (reads every joke, writes nothing):
 *   node functions/catalog.js
 * Write the file to Firestore (production):
 *   node functions/catalog.js --apply
 * Build a file of made-up jokes and serve it on this machine (touches nothing):
 *   node functions/catalog.js --synthetic 5000 --serve 8787
 * Save a file to disk as well: add `--out catalog.json.gz`
 */

const zlib = require("zlib");
const crypto = require("crypto");

const JOKES_COLLECTION = "jokes";
const CATALOG_COLLECTION = "catalog_files";
const CATALOG_DOCUMENT = "current";
const CHUNKS_COLLECTION = "chunks";

/** The app refuses a file whose `version` it doesn't know */
const FILE_VERSION = 1;
/** A Firestore document holds 1 MiB; this leaves room for the field names */
const CHUNK_BYTES = 900 * 1024;

// ---------- Building the file ----------

const text = (value) => (typeof value === "string" ? value : undefined);
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** A Firestore Timestamp (or anything shaped like one) as `{ seconds, nanoseconds }` */
function timestampParts(value) {
  if (!value || typeof value.seconds !== "number") return undefined;
  return { seconds: value.seconds, nanoseconds: value.nanoseconds || 0 };
}

function isLater(a, b) {
  return a.seconds !== b.seconds ? a.seconds > b.seconds : a.nanoseconds > b.nanoseconds;
}

/**
 * One joke as it goes in the file: the Firestore fields the app reads, under the same
 * names. Returns undefined for a document the app would skip (no text or no type).
 */
function catalogEntry(id, data) {
  if (typeof data.text !== "string" || typeof data.type !== "string") return undefined;

  const created = timestampParts(data.created_at);
  const entry = {
    id,
    text: data.text,
    type: data.type,
    character: text(data.character),
    tags: Array.isArray(data.tags) ? data.tags.filter((tag) => typeof tag === "string") : undefined,
    sfw: typeof data.sfw === "boolean" ? data.sfw : undefined,
    source: text(data.source),
    // Seconds since 1970, with the fraction
    created_at: created ? created.seconds + created.nanoseconds / 1e9 : undefined,
    rating_count: number(data.rating_count),
    rating_avg: number(data.rating_avg),
    likes: number(data.likes),
    dislikes: number(data.dislikes),
    shares: number(data.shares),
    popularity_score: number(data.popularity_score),
  };
  // Zero counts and missing fields are left out: the app's defaults are the same
  for (const key of Object.keys(entry)) {
    if (entry[key] === undefined || entry[key] === 0) delete entry[key];
  }
  return entry;
}

/**
 * @param {{id: string, data: object}[]} documents every document in `jokes`
 * @returns {{file: object, gzip: Buffer, etag: string}}
 */
function buildCatalogFile(documents, now = new Date()) {
  const jokes = [];
  let cursor;
  for (const { id, data } of documents) {
    const entry = catalogEntry(id, data);
    if (!entry) continue;
    jokes.push(entry);

    const updated = timestampParts(data.updated_at);
    if (updated && (!cursor || isLater(updated, cursor))) cursor = updated;
  }
  // Same bytes for the same jokes, whatever order Firestore returned them in
  jokes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const file = {
    version: FILE_VERSION,
    generated_at: Math.floor(now.getTime() / 1000),
    count: jokes.length,
    cursor: cursor || null,
    jokes,
  };
  const gzip = zlib.gzipSync(Buffer.from(JSON.stringify(file), "utf8"), { level: 9 });
  const etag = `"${crypto.createHash("sha256").update(gzip).digest("hex").slice(0, 32)}"`;
  return { file, gzip, etag };
}

// ---------- Storing it ----------

async function readAllJokes(db) {
  const snapshot = await db.collection(JOKES_COLLECTION).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }));
}

/**
 * Rebuilds the file from the `jokes` collection.
 * @returns {{count: number, bytes: number, chunks: number, etag: string, written: boolean}}
 */
async function publishCatalog(db, { dryRun = false, now = new Date() } = {}) {
  const { file, gzip, etag } = buildCatalogFile(await readAllJokes(db), now);
  // An empty collection is a broken read, not an empty catalog: keep the last file
  if (file.count === 0) throw new Error("No jokes read; the catalog file was left as it was");

  const chunks = [];
  for (let offset = 0; offset < gzip.length; offset += CHUNK_BYTES) {
    chunks.push(gzip.subarray(offset, offset + CHUNK_BYTES));
  }
  const summary = { count: file.count, bytes: gzip.length, chunks: chunks.length, etag, written: !dryRun };
  if (dryRun) return summary;

  const current = db.collection(CATALOG_COLLECTION).doc(CATALOG_DOCUMENT);
  const previous = await current.get();
  const previousChunks = previous.exists ? previous.data().chunks || 0 : 0;

  // One batch, so a reader never gets the new header with the old bytes
  const batch = db.batch();
  chunks.forEach((bytes, index) => {
    batch.set(current.collection(CHUNKS_COLLECTION).doc(String(index)), { etag, bytes });
  });
  for (let index = chunks.length; index < previousChunks; index++) {
    batch.delete(current.collection(CHUNKS_COLLECTION).doc(String(index)));
  }
  batch.set(current, {
    version: FILE_VERSION,
    etag,
    count: file.count,
    bytes: gzip.length,
    chunks: chunks.length,
    cursor: file.cursor,
    generated_at: now,
  });
  await batch.commit();
  return summary;
}

/** The stored file, or null when none has been published */
async function loadCatalog(db) {
  const current = db.collection(CATALOG_COLLECTION).doc(CATALOG_DOCUMENT);
  const [header, chunks] = await Promise.all([current.get(), current.collection(CHUNKS_COLLECTION).get()]);
  if (!header.exists) return null;

  const { etag, chunks: chunkCount, bytes } = header.data();
  const parts = [];
  for (let index = 0; index < chunkCount; index++) {
    const chunk = chunks.docs.find((doc) => doc.id === String(index));
    // Chunks from another build mean a write landed between the two reads
    if (!chunk || chunk.data().etag !== etag) return null;
    parts.push(chunk.data().bytes);
  }
  const gzip = Buffer.concat(parts);
  return gzip.length === bytes ? { gzip, etag } : null;
}

// ---------- Serving it ----------

/** How long one function instance keeps the file before reading Firestore again */
const MEMORY_SECONDS = 300;

/**
 * The `/catalog/jokes.json` handler.
 * @param {() => Promise<{gzip: Buffer, etag: string} | null>} load
 */
function createHandler(load) {
  let held = null;
  let heldAt = 0;

  return async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.set("Allow", "GET, HEAD").status(405).send("Method not allowed");
      return;
    }
    try {
      if (!held || Date.now() - heldAt > MEMORY_SECONDS * 1000) {
        held = await load();
        heldAt = Date.now();
      }
    } catch (error) {
      console.error("Reading the catalog file failed", error);
      held = null;
    }
    if (!held) {
      // Not cached: the app falls back to Firestore and tries the file again next time
      res.set("Cache-Control", "no-store").status(503).send("The catalog is not published yet");
      return;
    }

    res.set("ETag", held.etag);
    // Phones re-check after 5 minutes; the CDN holds a copy for an hour
    res.set("Cache-Control", "public, max-age=300, s-maxage=3600");
    res.set("Vary", "Accept-Encoding");
    if (req.get("If-None-Match") === held.etag) {
      res.status(304).end();
      return;
    }

    res.set("Content-Type", "application/json; charset=utf-8");
    if (/\bgzip\b/.test(req.get("Accept-Encoding") || "")) {
      res.set("Content-Encoding", "gzip").status(200).send(held.gzip);
    } else {
      res.status(200).send(zlib.gunzipSync(held.gzip));
    }
  };
}

// ---------- Made-up jokes, for testing the app at size ----------

/** `count` jokes shaped like the real ones: the same tellers, types and tags */
function syntheticDocuments(count, now = new Date()) {
  const tellers = [
    ["mr_funny", "dad_joke"], ["mr_funny", "knock_knock"], ["mr_potty", "dad_joke"],
    ["mr_bad", "dad_joke"], ["mr_love", "pickup_line"], ["mr_sad", "dad_joke"],
  ];
  const tags = [
    "animals", "food", "work", "school", "sports", "music", "technology", "science", "health",
    "weather", "nature", "family", "travel", "romantic", "movies", "religious",
  ];
  const holidays = ["christmas", "thanksgiving", "halloween"];
  const nouns = ["scarecrow", "bicycle", "skeleton", "pizza", "computer", "banana", "teacher", "penguin", "dentist", "robot"];
  const seconds = Math.floor(now.getTime() / 1000);

  const documents = [];
  for (let index = 0; index < count; index++) {
    const [character, type] = tellers[index % tellers.length];
    const noun = nouns[index % nouns.length];
    const jokeTags = ["wordplay"];
    if (index % 3 !== 0) jokeTags.push(tags[index % tags.length]);
    if (index % 7 === 0) jokeTags.push(tags[(index * 5) % tags.length]);
    if (index % 25 === 0) jokeTags.push(holidays[(index / 25) % holidays.length]);

    let jokeText;
    if (type === "knock_knock") {
      jokeText = `Knock, knock.\nWho's there?\nNoun${index}.\n\nNoun${index} who?\nNoun${index} the ${noun} at your door, number ${index}!`;
    } else if (type === "pickup_line") {
      jokeText = `Are you a ${noun}, number ${index}?\n\nBecause you are outstanding in my field.`;
    } else {
      jokeText = `Why did the ${noun} win award number ${index} at the county fair this year?\n\nBecause it was outstanding in its field, and nobody else showed up.`;
    }

    // Added over the last two years, a few of them in the last month
    const age = Math.floor((index / count) * 730 * 86400);
    documents.push({
      id: `synthetic_${String(index).padStart(5, "0")}`,
      data: {
        text: jokeText,
        type,
        character,
        tags: jokeTags,
        sfw: true,
        source: "synthetic",
        created_at: { seconds: seconds - age, nanoseconds: 0 },
        updated_at: { seconds: seconds - Math.floor(age / 2), nanoseconds: 0 },
        rating_count: index % 40,
        rating_avg: 1 + (index % 5),
        likes: index % 90,
        dislikes: index % 11,
        shares: index % 6,
        popularity_score: 0,
      },
    });
  }
  return documents;
}

module.exports = {
  publishCatalog, loadCatalog, createHandler, buildCatalogFile, catalogEntry, syntheticDocuments,
  CATALOG_COLLECTION, FILE_VERSION,
};

// ---------- Command line ----------

if (require.main === module) {
  const path = require("path");
  const fs = require("fs");

  const args = process.argv.slice(2);
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const synthetic = valueOf("--synthetic");
  const out = valueOf("--out");
  const port = valueOf("--serve");
  const apply = args.includes("--apply");

  const describe = (summary) =>
    `${summary.count} jokes, ${(summary.bytes / 1024).toFixed(0)} KB gzipped, ${summary.chunks} chunk(s), etag ${summary.etag}`;

  (async () => {
    if (synthetic || out || port) {
      let documents;
      if (synthetic) {
        documents = syntheticDocuments(parseInt(synthetic, 10));
      } else {
        documents = await readAllJokes(productionFirestore());
      }
      const built = buildCatalogFile(documents);
      console.log(describe({ count: built.file.count, bytes: built.gzip.length, chunks: Math.ceil(built.gzip.length / CHUNK_BYTES), etag: built.etag }));
      if (out) {
        fs.writeFileSync(out, built.gzip);
        console.log(`Wrote ${out}`);
      }
      if (port) {
        const handler = createHandler(async () => ({ gzip: built.gzip, etag: built.etag }));
        require("http").createServer((req, res) => handler(asExpress(req), asExpressResponse(res)))
          .listen(parseInt(port, 10), () => console.log(`Serving on http://localhost:${port}/catalog/jokes.json`));
      }
      return;
    }

    const summary = await publishCatalog(productionFirestore(), { dryRun: !apply });
    console.log(`${apply ? "Catalog file written" : "Catalog file, preview only (nothing written)"}: ${describe(summary)}`);
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });

  function productionFirestore() {
    const { initializeApp, cert } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const keyPath = path.join(__dirname, "..", "scripts", "serviceAccountKey.json");
    if (fs.existsSync(keyPath)) {
      initializeApp({ credential: cert(JSON.parse(fs.readFileSync(keyPath, "utf8"))) });
    } else {
      initializeApp({ projectId: "mr-funny-jokes" });
    }
    return getFirestore();
  }

  // Just enough of Express's request and response for the handler to run under plain http
  function asExpress(req) {
    req.get = (name) => req.headers[name.toLowerCase()];
    return req;
  }
  function asExpressResponse(res) {
    res.set = (name, value) => { res.setHeader(name, value); return res; };
    res.status = (code) => { res.statusCode = code; return res; };
    res.send = (body) => res.end(body);
    return res;
  }
}
