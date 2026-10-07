'use strict';

const { inflateSync } = require('node:zlib');

// Browser screenshots are 8-bit, non-interlaced RGB/RGBA PNGs. Decode only that
// deliberately small surface, so pixel regressions need no image dependency.
function readPNG(buffer) {
  if (!buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Not a PNG');
  let width; let height; let channels; const chunks = [];
  for (let offset = 8; offset + 12 <= buffer.length;) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const payload = buffer.subarray(offset + 8, offset + 8 + size);
    if (payload.length !== size) throw new Error('Truncated PNG');
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0); height = payload.readUInt32BE(4);
      channels = payload[9] === 2 ? 3 : payload[9] === 6 ? 4 : 0;
      if (payload[8] !== 8 || !channels || payload[10] || payload[11] || payload[12]) {
        throw new Error('Expected an 8-bit non-interlaced RGB/RGBA browser screenshot');
      }
    } else if (type === 'IDAT') chunks.push(payload);
    else if (type === 'IEND') break;
    offset += size + 12;
  }
  if (!width || !height || !channels || !chunks.length) throw new Error('Incomplete PNG');
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(chunks));
  if (raw.length !== (stride + 1) * height) throw new Error('Unexpected PNG raster length');
  const data = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  const paeth = (a, b, c) => {
    const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    if (filter > 4) throw new Error(`Unsupported PNG filter ${filter}`);
    const row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = previous[x]; const c = x >= channels ? previous[x - channels] : 0;
      const predictor = [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][filter];
      row[x] = (raw[y * (stride + 1) + 1 + x] + predictor) & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4; const input = x * channels;
      data[out] = row[input]; data[out + 1] = row[input + 1]; data[out + 2] = row[input + 2];
      data[out + 3] = channels === 4 ? row[input + 3] : 255;
    }
    previous = row;
  }
  return { width, height, data };
}

function visitPixels(a, b, bounds, visit) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Screenshot dimensions changed');
  const left = Math.max(0, Math.ceil(bounds.x)); const top = Math.max(0, Math.ceil(bounds.y));
  const right = Math.min(a.width, Math.floor(bounds.x + bounds.width));
  const bottom = Math.min(a.height, Math.floor(bounds.y + bounds.height));
  if (right <= left || bottom <= top) throw new Error('Empty screenshot sample');
  let count = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) {
    const offset = (y * a.width + x) * 4;
    visit(a.data.subarray(offset, offset + 3), b.data.subarray(offset, offset + 3)); count += 1;
  }
  return count;
}

function meanDifference(a, b, bounds) {
  let total = 0;
  const count = visitPixels(a, b, bounds, (x, y) => {
    total += (Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2])) / 3;
  });
  return total / count;
}

function readableGlyphPixels(visible, hidden, bounds) {
  const luminance = rgb => [...rgb].reduce((sum, value, index) => {
    const s = value / 255;
    return sum + (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
  }, 0);
  let readable = 0; let changed = 0;
  visitPixels(visible, hidden, bounds, (ink, background) => {
    if (Math.max(...ink.map((channel, i) => Math.abs(channel - background[i]))) < 25) return;
    changed += 1;
    const first = luminance(ink); const second = luminance(background);
    if ((Math.max(first, second) + .05) / (Math.min(first, second) + .05) >= 4.5) readable += 1;
  });
  return { readable, changed };
}

module.exports = { readPNG, meanDifference, readableGlyphPixels };
