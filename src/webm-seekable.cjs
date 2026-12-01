// MediaRecorder writes a live stream: no duration and no index, so players cannot seek.
// This rewrites the container (never the picture or sound) with Duration, SeekHead and Cues up front.
const fsp = require('node:fs/promises');
const ID = { ebml: 0x1a45dfa3, segment: 0x18538067, info: 0x1549a966, tracks: 0x1654ae6b, cluster: 0x1f43b675, cues: 0x1c53bb6b, seekHead: 0x114d9b74, duration: 0x4489,
  scale: 0x2ad7b1, timecode: 0xe7, simple: 0xa3, group: 0xa0, block: 0xa1, reference: 0xfb, track: 0xae, number: 0xd7, type: 0x83, void: 0xec, crc: 0xbf };
const TOP = new Set([ID.info, ID.tracks, ID.cluster, ID.cues, ID.seekHead, 0x1254c367, 0x1043a770, 0x1941a469]);

function idBytes(id) { const hex = id.toString(16); return Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex'); }
function uint(value, width = 8) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(value)); return b.subarray(8 - width); }
function sizeBytes(size) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(size) | (1n << 56n)); return b; }
function element(id, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([idBytes(id), sizeBytes(body.length), body]); }
function header(buffer, at) {
  if (at >= buffer.length || !buffer[at]) return null;
  const idLength = Math.clz32(buffer[at]) - 23;
  if (idLength > 4 || at + idLength >= buffer.length) return null;
  const id = buffer.readUIntBE(at, idLength), p = at + idLength, first = buffer[p];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (p + length > buffer.length) return null;
  let value = first & ((1 << (8 - length)) - 1), unknown = value === (1 << (8 - length)) - 1;
  for (let i = 1; i < length; i++) { value = value * 256 + buffer[p + i]; if (buffer[p + i] !== 255) unknown = false; }
  return { id, start: at, data: p + length, size: unknown ? null : value };
}
function children(buffer) {
  const list = [];
  for (let at = 0; at < buffer.length;) {
    const e = header(buffer, at);
    if (!e || e.size === null || e.data + e.size > buffer.length) throw new Error('Structură WebM invalidă.');
    list.push({ id: e.id, raw: buffer.subarray(at, e.data + e.size), body: buffer.subarray(e.data, e.data + e.size) });
    at = e.data + e.size;
  }
  return list;
}
const number = buffer => buffer.reduce((value, byte) => value * 256 + byte, 0);

async function makeSeekable(source, target) {
  const input = await fsp.open(source, 'r');
  let output;
  try {
    const total = (await input.stat()).size;
    const read = async (at, length) => {
      const buffer = Buffer.alloc(Math.max(0, Math.min(length, total - at)));
      let done = 0;
      while (done < buffer.length) { const { bytesRead } = await input.read(buffer, done, buffer.length - done, at + done); if (!bytesRead) break; done += bytesRead; }
      return buffer.subarray(0, done);
    };
    const next = async at => { const e = header(await read(at, 12), 0); return e && { ...e, start: at, data: at + e.data }; };
    const ebml = await next(0);
    if (ebml?.id !== ID.ebml) throw new Error('Fișierul nu este WebM.');
    const segment = await next(ebml.data + ebml.size);
    if (segment?.id !== ID.segment) throw new Error('Segment WebM lipsă.');

    let info, tracks, cluster, videoTrack = 0, at = segment.data, hasCues = false, lastTime = 0;
    const clusters = [], lastByTrack = new Map();
    let step = 33;
    while (at < total) {
      const e = await next(at);
      if (!e) break;
      if (e.id === ID.cluster) { cluster = { time: 0, from: e.data, to: e.data, keyAt: null }; clusters.push(cluster); at = e.data; continue; }
      if (e.size === null || e.data + e.size > total) break; // truncated tail of an interrupted recording
      const end = e.data + e.size;
      if (TOP.has(e.id) || !cluster) {
        if (e.id === ID.info) info = await read(e.data, e.size);
        else if (e.id === ID.tracks) {
          tracks = await read(e.start, end - e.start);
          const video = children(tracks.subarray(e.data - e.start)).filter(x => x.id === ID.track).map(x => children(x.body)).find(list => list.some(x => x.id === ID.type && number(x.body) === 1));
          videoTrack = video ? number(video.find(x => x.id === ID.number).body) : 1;
        } else if (e.id === ID.cues) hasCues = true;
        if (cluster) cluster = undefined;
        at = end; continue;
      }
      if (e.id === ID.timecode) cluster.time = number(await read(e.data, e.size));
      else if (e.id === ID.simple || e.id === ID.group) {
        let head, key;
        if (e.id === ID.simple) { head = await read(e.data, 12); }
        else { const list = children(await read(e.data, e.size)); head = list.find(x => x.id === ID.block)?.body; key = !list.some(x => x.id === ID.reference); }
        if (head?.length > 4) {
          const length = Math.clz32(head[0]) - 23, trackNumber = head.readUIntBE(0, length) - 2 ** (7 * length);
          if (key === undefined) key = Boolean(head[length + 2] & 0x80);
          const time = cluster.time + head.readInt16BE(length);
          if (lastByTrack.has(trackNumber) && trackNumber === videoTrack) step = Math.max(1, Math.min(1000, time - lastByTrack.get(trackNumber)));
          lastByTrack.set(trackNumber, time);
          lastTime = Math.max(lastTime, time);
          if (key && trackNumber === videoTrack) (cluster.keys ||= []).push({ time, relative: e.start - cluster.from });
        }
      }
      cluster.to = end; at = end;
    }
    if (!info || !tracks || !lastByTrack.size) throw new Error('Clipul nu conține cadre.');
    if (hasCues) return false; // already seekable
    const kept = clusters.filter(c => c.to > c.from);
    const infoList = children(info), scale = infoList.find(x => x.id === ID.scale);
    if (scale && number(scale.body) !== 1000000) throw new Error('Scală de timp neașteptată.');
    const duration = Buffer.alloc(8); duration.writeDoubleBE(lastTime + step);
    const newInfo = element(ID.info, ...infoList.filter(x => ![ID.duration, ID.void, ID.crc].includes(x.id)).map(x => x.raw), element(ID.duration, duration));
    // Every integer has a fixed width, so the index size is known before the positions are.
    const buildCues = offsets => element(ID.cues, ...kept.flatMap((c, i) => (c.keys || []).map(k =>
      element(0xbb, element(0xb3, uint(k.time)), element(0xb7, element(0xf7, uint(videoTrack, 1)), element(0xf1, uint(offsets[i])), element(0xf0, uint(k.relative)))))));
    const buildSeek = (a, b, c) => element(ID.seekHead, ...[[ID.info, a], [ID.tracks, b], [ID.cues, c]].map(([id, position]) => element(0x4dbb, element(0x53ab, idBytes(id)), element(0x53ac, uint(position)))));
    const seekLength = buildSeek(0, 0, 0).length, cuesLength = buildCues(kept.map(() => 0)).length;
    let position = seekLength + newInfo.length + tracks.length + cuesLength;
    const offsets = kept.map(c => { const start = position; position += 12 + c.to - c.from; return start; });
    output = await fsp.open(target, 'wx', 0o600);
    const write = async buffer => { for (let done = 0; done < buffer.length;) done += (await output.write(buffer, done)).bytesWritten; };
    await write(Buffer.concat([await read(0, ebml.data + ebml.size), idBytes(ID.segment), sizeBytes(position),
      buildSeek(seekLength, seekLength + newInfo.length, seekLength + newInfo.length + tracks.length), newInfo, tracks, buildCues(offsets)]));
    for (const c of kept) {
      await write(Buffer.concat([idBytes(ID.cluster), sizeBytes(c.to - c.from)]));
      for (let p = c.from; p < c.to; p += 4194304) {
        const chunk = await read(p, Math.min(4194304, c.to - p));
        if (chunk.length !== Math.min(4194304, c.to - p)) throw new Error('Citire incompletă.');
        await write(chunk);
      }
    }
    await output.sync();
    return true;
  } catch (error) {
    if (output) { await output.close().catch(() => {}); output = undefined; await fsp.rm(target, { force: true }).catch(() => {}); }
    throw error;
  } finally { await output?.close(); await input.close(); }
}
// Answers "Range: bytes=…", which the video player needs in order to jump.
function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value || '');
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : false;
}
module.exports = { makeSeekable, parseRange };
