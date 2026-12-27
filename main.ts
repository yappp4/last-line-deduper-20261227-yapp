// Last-Line Deduper — keep each distinct line once, at its last occurrence,
// in the order of those last occurrences. Byte-exact, LF-terminated lines.
//
// One backward pass over the input bytes does everything:
//   * scanning a line backwards finds its start and hashes its bytes;
//   * each byte is speculatively copied to the compaction frontier at the
//     end of the buffer (kept lines accumulate there, already in final
//     order, because they are discovered last-to-first);
//   * an open-addressing table keyed by (hash, length) with a full byte
//     comparison against the compacted copy decides keep vs duplicate.
// A duplicate simply leaves the frontier where it was; its speculative
// copy sits left of the frontier and is overwritten by later keeps.
// The answer is the buffer suffix starting at the frontier.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

function main(): void {
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const names = readdirSync(inDir);
  let name = names[0];
  for (let i = 0; i < names.length; i++) {
    if (names[i].endsWith(".in")) { name = names[i]; break; }
  }
  const buf = readFileSync(inDir + "/" + name);
  const a = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  const n = a.length;
  if (n === 0) {
    writeFileSync(outDir + "/" + name.replace(/\.in$/, ".out"), buf);
    return;
  }

  // Hash table: parallel typed arrays, linear probing. dest holds the
  // compacted offset + 1 so 0 marks an empty slot.
  let cap = 1024;
  while (cap < (n >> 3) && cap < 2097152) cap <<= 1;
  let mask = cap - 1;
  let hashes = new Int32Array(cap);
  let dests = new Int32Array(cap);
  let lens = new Int32Array(cap);
  let count = 0;
  let growAt = (cap * 7) / 10;

  let writeEnd = n; // compaction frontier; answer is a[writeEnd..n]
  let e = n;        // current line is a[s..e], a[e-1] is its LF
  while (e > 0) {
    // Scan the line backwards: hash its bytes and speculatively copy
    // them (LF first) to just left of the frontier. The copy target is
    // never left of the byte being read, so unread bytes stay intact.
    let dp = writeEnd - 1;
    a[dp] = 10;
    let h = 0;
    let i = e - 2;
    while (i >= 0) {
      const b = a[i];
      if (b === 10) break;
      a[--dp] = b;
      h = ((h << 5) - h + b) | 0;
      i--;
    }
    const s = i + 1;
    const len = e - s; // includes the LF
    // Strong finalizer: most lines are a few bytes, so the raw polynomial
    // hash occupies a tiny range and would cluster catastrophically in
    // the low bucket bits. The multiply spreads it over the whole table.
    h = Math.imul(h ^ (len << 8) ^ len, 2654435761);
    h ^= h >>> 13;

    // Probe for an identical line already kept.
    let slot = h & mask;
    let dup = false;
    for (;;) {
      const d = dests[slot];
      if (d === 0) break;
      if (hashes[slot] === h && lens[slot] === len) {
        const cand = d - 1;
        let same = true;
        for (let j = 0; j < len; j++) {
          if (a[cand + j] !== a[dp + j]) { same = false; break; }
        }
        if (same) { dup = true; break; }
      }
      slot = (slot + 1) & mask;
    }

    if (!dup) {
      if (count >= growAt) {
        // Double the table and reinsert by stored hash, then re-probe.
        const oldHashes = hashes, oldDests = dests, oldLens = lens;
        cap <<= 1; mask = cap - 1; growAt = (cap * 7) / 10;
        hashes = new Int32Array(cap);
        dests = new Int32Array(cap);
        lens = new Int32Array(cap);
        for (let k = 0; k < oldDests.length; k++) {
          const d = oldDests[k];
          if (d === 0) continue;
          let t = oldHashes[k] & mask;
          while (dests[t] !== 0) t = (t + 1) & mask;
          hashes[t] = oldHashes[k]; dests[t] = d; lens[t] = oldLens[k];
        }
        slot = h & mask;
        while (dests[slot] !== 0) slot = (slot + 1) & mask;
      }
      hashes[slot] = h;
      dests[slot] = dp + 1;
      lens[slot] = len;
      count++;
      writeEnd = dp; // commit the speculative copy
    }
    e = s;
  }

  writeFileSync(
    outDir + "/" + name.replace(/\.in$/, ".out"),
    buf.subarray(writeEnd),
  );
}

main();
