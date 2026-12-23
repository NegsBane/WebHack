#!/usr/bin/env node
// SPDX-License-Identifier: NGPL
/**
 * Makes the larger tile sheets from the 16x16 one (nhtiles.png, see
 * convert-nethack-tiles.mjs), one tile at a time so that neighboring tiles
 * don't affect each other:
 *   src/assets/nhtiles32.png   doubled once
 *   src/assets/nhtiles64.png   doubled twice
 *
 * The doubling follows the published Scale2x rule (https://www.scale2x.it/),
 * written for WebHack from its description: a pixel becomes 2x2, and each
 * corner takes the color of the two pixels beside it when those two match and
 * the pixel isn't in the middle of a straight line.  It adds no new colors, so
 * the sheets are saved with a palette.
 *
 * usage: node scripts/scale-tiles.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

const TILE = 16

/** the sheet as one 0xRRGGBB number per pixel; reads what convert-nethack-tiles.mjs writes (8-bit RGBA, unfiltered) */
function readSheet(file) {
  const png = readFileSync(file)
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
  if (png[24] !== 8 || png[25] !== 6) throw new Error(`${file}: expected 8-bit RGBA`)
  const parts = []
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
  }
  const rows = inflateSync(Buffer.concat(parts))
  const pixels = new Uint32Array(width * height)
  for (let y = 0, at = 0; y < height; y++) {
    if (rows[at++] !== 0) throw new Error(`${file}: expected unfiltered rows`)
    for (let x = 0; x < width; x++, at += 4) pixels[y * width + x] = rows.readUIntBE(at, 3)
  }
  return { width, height, pixels }
}

/** an 8-bit palette PNG */
function writeSheet(file, width, height, pixels) {
  const colors = [...new Set(pixels)]
  if (colors.length > 256) throw new Error(`${file}: ${colors.length} colors don't fit a palette`)
  const index = new Map(colors.map((c, i) => [c, i]))
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows[y * (width + 1) + 1 + x] = index.get(pixels[y * width + x])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 3], 8)
  const palette = Buffer.alloc(colors.length * 3)
  colors.forEach((c, i) => palette.writeUIntBE(c, i * 3, 3))
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  writeFileSync(file, Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header), chunk('PLTE', palette), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]))
}

/** a size x size tile, doubled; beyond the tile's edge its border pixels repeat */
function double(tile, size) {
  const at = (x, y) => tile[Math.min(Math.max(y, 0), size - 1) * size + Math.min(Math.max(x, 0), size - 1)]
  const out = new Uint32Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const self = at(x, y), up = at(x, y - 1), down = at(x, y + 1), left = at(x - 1, y), right = at(x + 1, y)
      const line = up === down || left === right
      const corner = (a, b) => (!line && a === b ? a : self)
      const to = y * 2 * size * 2 + x * 2
      out[to] = corner(up, left)
      out[to + 1] = corner(up, right)
      out[to + size * 2] = corner(down, left)
      out[to + size * 2 + 1] = corner(down, right)
    }
  }
  return out
}

const sheet = readSheet('src/assets/nhtiles.png')
for (const [file, times] of [['src/assets/nhtiles32.png', 1], ['src/assets/nhtiles64.png', 2]]) {
  const scale = 2 ** times, size = TILE * scale, width = sheet.width * scale, height = sheet.height * scale
  const pixels = new Uint32Array(width * height)
  for (let top = 0; top < sheet.height; top += TILE) {
    for (let left = 0; left < sheet.width; left += TILE) {
      let tile = new Uint32Array(TILE * TILE)
      for (let y = 0; y < TILE; y++) tile.set(sheet.pixels.subarray((top + y) * sheet.width + left, (top + y) * sheet.width + left + TILE), y * TILE)
      for (let s = TILE; s < size; s *= 2) tile = double(tile, s)
      for (let y = 0; y < size; y++) pixels.set(tile.subarray(y * size, (y + 1) * size), (top * scale + y) * width + left * scale)
    }
  }
  writeSheet(file, width, height, pixels)
  console.log(`${file}: ${width}x${height}`)
}
