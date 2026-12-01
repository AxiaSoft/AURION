/* The ZIP reader shared by the parity harness and its stand-in. */
const zlib = require("node:zlib");

function zipShape(zip, count) {
  const locals = [];
  const central = [];
  let at = 0;
  const hex = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, "0");
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 26);
    const compLen = zip.readUInt32LE(at + 18);
    locals.push({
      signature: hex(zip.readUInt32LE(at)),
      version: zip.readUInt16LE(at + 4),
      flags: zip.readUInt16LE(at + 6),
      method: zip.readUInt16LE(at + 8),
      modTime: zip.readUInt16LE(at + 10),
      modDate: zip.readUInt16LE(at + 12),
      crc: hex(zip.readUInt32LE(at + 14)),
      uncompressed: zip.readUInt32LE(at + 22),
      nameLength: nameLen,
      extraLength: zip.readUInt16LE(at + 28),
      name: zip.slice(at + 30, at + 30 + nameLen).toString("utf8"),
    });
    at += 30 + nameLen + compLen;
  }
  const centralStart = at;
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 28);
    central.push({
      signature: hex(zip.readUInt32LE(at)),
      versionMadeBy: zip.readUInt16LE(at + 4),
      versionNeeded: zip.readUInt16LE(at + 6),
      flags: zip.readUInt16LE(at + 8),
      method: zip.readUInt16LE(at + 10),
      crc: hex(zip.readUInt32LE(at + 16)),
      uncompressed: zip.readUInt32LE(at + 24),
      nameLength: nameLen,
      commentLength: zip.readUInt16LE(at + 32),
      diskStart: zip.readUInt16LE(at + 34),
      internalAttrs: zip.readUInt16LE(at + 36),
      externalAttrs: zip.readUInt32LE(at + 38),
      name: zip.slice(at + 46, at + 46 + nameLen).toString("utf8"),
    });
    at += 46 + nameLen;
  }
  const end = at;
  return {
    locals,
    central,
    endSignature: hex(zip.readUInt32LE(end)),
    entriesOnDisk: zip.readUInt16LE(end + 8),
    entriesTotal: zip.readUInt16LE(end + 10),
    centralSize: zip.readUInt32LE(end + 12) === end - centralStart,
    centralOffsetIsEndOfBody: zip.readUInt32LE(end + 16) === centralStart,
    commentLength: zip.readUInt16LE(end + 20),
    trailingBytes: zip.length - (end + 22),
  };
}

/* Reads the archive back the way a reader would - following the
   central directory, inflating each entry - which is what proves the
   file is one that can be opened at all. */
function unzip(zip) {
  const out = {};
  const count = zip.readUInt16LE(zip.length - 22 + 10);
  let at = zip.readUInt32LE(zip.length - 22 + 16);
  for (let i = 0; i < count; i++) {
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const name = zip.slice(at + 46, at + 46 + nameLen).toString("utf8");
    const local = zip.readUInt32LE(at + 42);
    const compLen = zip.readUInt32LE(at + 20);
    const localNameLen = zip.readUInt16LE(local + 26);
    const localExtraLen = zip.readUInt16LE(local + 28);
    const start = local + 30 + localNameLen + localExtraLen;
    out[name] = zlib.inflateRawSync(zip.slice(start, start + compLen)).toString("utf8");
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}


module.exports = { zipShape, unzip };
