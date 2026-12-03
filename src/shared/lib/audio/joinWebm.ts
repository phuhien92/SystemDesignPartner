// A resumed interview has audio recorded by two or more MediaRecorder runs. Each run is a whole WebM stream whose
// time starts at zero, and a player that is handed the streams back to back stops at the first join. This puts the
// later streams' clusters after the first stream with their times moved on, so the result is one stream.
// It reads only what Chromium's MediaRecorder writes (an unknown-size segment, Opus in simple blocks); anything
// else returns undefined and the caller keeps the pieces as they were.

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_CLUSTER = 0x1f43b675;
const ID_TIMECODE = 0xe7;
const ID_SIMPLE_BLOCK = 0xa3;
// Elements that sit beside clusters in a segment; one of these ends a cluster whose size is unknown.
const SEGMENT_CHILDREN = new Set([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1c53bb6b, 0x1254c367, 0x1043a770, 0x1941a469, ID_CLUSTER]);
// MediaRecorder writes 20 ms Opus frames; the last frame's length is not in the file.
const FRAME_MS = 20;

type Cluster = { start: number; end: number; timecodeStart: number; timecodeEnd: number; timecode: number; lastRelative: number };
type Piece = { headerEnd: number; clusters: Cluster[]; end: number };

function readId(b: Uint8Array, p: number): { id: number; len: number } | undefined {
  const first = b[p];
  if (first === undefined) return undefined;
  let len = 1;
  for (let mask = 0x80; len <= 4 && !(first & mask); mask >>= 1) len++;
  if (len > 4 || p + len > b.length) return undefined;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[p + i];
  return { id, len };
}

/** size -1 means unknown. */
function readSize(b: Uint8Array, p: number): { size: number; len: number } | undefined {
  const first = b[p];
  if (first === undefined) return undefined;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    len++;
    mask >>= 1;
  }
  if (len > 8 || p + len > b.length) return undefined;
  let size = first & (mask - 1);
  let allOnes = size === mask - 1;
  for (let i = 1; i < len; i++) {
    size = size * 256 + b[p + i];
    if (b[p + i] !== 0xff) allOnes = false;
  }
  return { size: allOnes ? -1 : size, len };
}

function readUint(b: Uint8Array, p: number, len: number): number {
  let value = 0;
  for (let i = 0; i < len; i++) value = value * 256 + b[p + i];
  return value;
}

/** A child that was cut short by a crash and has the next recording written over its end looks as if it held that recording's header. */
function containsStreamStart(b: Uint8Array, from: number, to: number): boolean {
  for (let p = from; p + 4 <= to; p++) if (b[p] === 0x1a && b[p + 1] === 0x45 && b[p + 2] === 0xdf && b[p + 3] === 0xa3) return true;
  return false;
}

/** A cluster, cut at its last whole child if the file ends inside one. */
function parseCluster(b: Uint8Array, start: number, contentStart: number, declaredEnd: number): Cluster | undefined {
  const limit = Math.min(b.length, declaredEnd);
  let p = contentStart;
  let end = contentStart;
  let timecode: { start: number; end: number; value: number } | undefined;
  let lastRelative = 0;
  while (p < limit) {
    const id = readId(b, p);
    if (!id || id.id === ID_EBML || SEGMENT_CHILDREN.has(id.id)) break;
    const size = readSize(b, p + id.len);
    if (!size || size.size < 0) break;
    const bodyStart = p + id.len + size.len;
    const next = bodyStart + size.size;
    if (next > limit || containsStreamStart(b, bodyStart, next)) break;
    if (id.id === ID_TIMECODE) timecode = { start: p, end: next, value: readUint(b, bodyStart, size.size) };
    else if (id.id === ID_SIMPLE_BLOCK && size.size >= 4) {
      const relative = (b[bodyStart + 1] << 8) | b[bodyStart + 2];
      lastRelative = Math.max(lastRelative, relative >= 0x8000 ? relative - 0x10000 : relative);
    }
    p = next;
    end = next;
  }
  if (!timecode) return undefined;
  return { start, end, timecodeStart: timecode.start, timecodeEnd: timecode.end, timecode: timecode.value, lastRelative };
}

function parsePiece(b: Uint8Array): Piece | undefined {
  const ebml = readId(b, 0);
  if (!ebml || ebml.id !== ID_EBML) return undefined;
  const ebmlSize = readSize(b, ebml.len);
  if (!ebmlSize || ebmlSize.size < 0) return undefined;
  let p = ebml.len + ebmlSize.len + ebmlSize.size;
  const segment = readId(b, p);
  if (!segment || segment.id !== ID_SEGMENT) return undefined;
  const segmentSize = readSize(b, p + segment.len);
  // A known segment size would be wrong once clusters are added.
  if (!segmentSize || segmentSize.size >= 0) return undefined;
  p += segment.len + segmentSize.len;
  let headerEnd: number | undefined;
  const clusters: Cluster[] = [];
  while (p < b.length) {
    const id = readId(b, p);
    const size = id && readSize(b, p + id.len);
    if (!id || !size) break;
    const bodyStart = p + id.len + size.len;
    if (id.id === ID_CLUSTER) {
      headerEnd ??= p;
      const cluster = parseCluster(b, p, bodyStart, size.size < 0 ? b.length : bodyStart + size.size);
      if (!cluster) break;
      clusters.push(cluster);
      p = cluster.end;
      continue;
    }
    if (size.size < 0 || headerEnd !== undefined) break;
    p = bodyStart + size.size;
  }
  if (headerEnd === undefined || clusters.length === 0) return undefined;
  return { headerEnd, clusters, end: p };
}

function startsStream(b: Uint8Array, p: number): boolean {
  return b[p] === 0x1a && b[p + 1] === 0x45 && b[p + 2] === 0xdf && b[p + 3] === 0xa3;
}

/** The streams in a run of bytes. A tail cut short by a crash is dropped up to where the next stream starts. */
function splitStreams(b: Uint8Array): Uint8Array[] | undefined {
  const streams: Uint8Array[] = [];
  let at = 0;
  while (at < b.length) {
    const piece = parsePiece(b.subarray(at));
    if (!piece) return undefined;
    streams.push(b.subarray(at, at + piece.end));
    at += piece.end;
    while (at < b.length && !startsStream(b, at)) at++;
  }
  return streams;
}

function uintBytes(value: number): number[] {
  const out: number[] = [];
  let v = value;
  do {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  } while (v > 0);
  return out;
}

function movedCluster(b: Uint8Array, c: Cluster, shiftMs: number): Uint8Array {
  const timecode = uintBytes(c.timecode + shiftMs);
  const before = b.subarray(clusterContentStart(b, c), c.timecodeStart);
  const element = Uint8Array.from([ID_TIMECODE, 0x80 | timecode.length, ...timecode]);
  const after = b.subarray(c.timecodeEnd, c.end);
  const length = before.length + element.length + after.length;
  const header = Uint8Array.from([0x1f, 0x43, 0xb6, 0x75, 0x01, ...Array.from({ length: 7 }, (_, i) => Math.floor(length / 256 ** (6 - i)) % 256)]);
  const out = new Uint8Array(header.length + length);
  out.set(header, 0);
  out.set(before, header.length);
  out.set(element, header.length + before.length);
  out.set(after, header.length + before.length + element.length);
  return out;
}

function clusterContentStart(b: Uint8Array, c: Cluster): number {
  const id = readId(b, c.start)!;
  return c.start + id.len + readSize(b, c.start + id.len)!.len;
}

/**
 * The recordings as one stream: each argument is one or more whole streams back to back. Undefined when any is
 * not a WebM this can read, in which case the caller keeps the bytes as they are.
 */
export function joinWebm(...parts: Uint8Array[]): Uint8Array | undefined {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  const streams = splitStreams(all);
  if (!streams || streams.length === 0) return undefined;
  if (streams.length === 1) return streams[0];
  const out: Uint8Array[] = [];
  let shiftMs = 0;
  for (const [i, bytes] of streams.entries()) {
    const { headerEnd, clusters } = parsePiece(bytes)!;
    if (i === 0) out.push(bytes.subarray(0, headerEnd));
    for (const c of clusters) out.push(i === 0 ? bytes.subarray(c.start, c.end) : movedCluster(bytes, c, shiftMs));
    const last = clusters[clusters.length - 1];
    shiftMs += last.timecode + last.lastRelative + FRAME_MS;
  }
  const joined = new Uint8Array(out.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of out) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** Where the last frame of a stream ends, for checking a join. */
export function webmDurationMs(stream: Uint8Array): number | undefined {
  const piece = parsePiece(stream);
  const last = piece?.clusters[piece.clusters.length - 1];
  return last ? last.timecode + last.lastRelative + FRAME_MS : undefined;
}
