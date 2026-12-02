import zlib from 'zlib';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const toCrc = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(toCrc);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Creates a minimal valid 16x16 PNG image.
 */
export function createValidPng(options: { width?: number; height?: number; addExif?: boolean; seed?: number } = {}): Buffer {
  const width = options.width !== undefined ? options.width : 16;
  const height = options.height !== undefined ? options.height : 16;
  const fillVal = (options.seed !== undefined ? options.seed : 0x80) & 0xff;

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // IHDR: 13 bytes
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type: truecolor RGB
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = makePngChunk('IHDR', ihdrData);

  const chunks = [sig, ihdrChunk];

  // Optional EXIF / text metadata with GPS
  if (options.addExif) {
    const exifPayload = Buffer.from('GPS: Lat 12.9716, Lon 77.5946 - Camera Model XYZ-900', 'utf8');
    const textChunk = makePngChunk('tEXt', exifPayload);
    chunks.push(textChunk);
  }

  // Raw uncompressed scanline data: 1 filter byte (0) + 3 bytes RGB per pixel
  const scanlineLen = 1 + width * 3;
  const rawData = Buffer.alloc(scanlineLen * height, fillVal);
  for (let y = 0; y < height; y++) {
    rawData[y * scanlineLen] = 0; // None filter
  }
  const compressed = zlib.deflateSync(rawData);
  const idatChunk = makePngChunk('IDAT', compressed);
  chunks.push(idatChunk);

  // IEND chunk
  const iendChunk = makePngChunk('IEND', Buffer.alloc(0));
  chunks.push(iendChunk);

  return Buffer.concat(chunks);
}

/**
 * Creates a minimal valid 16x16 baseline JPEG image.
 */
export function createValidJpeg(options: { width?: number; height?: number; addExif?: boolean } = {}): Buffer {
  const width = options.width !== undefined ? options.width : 16;
  const height = options.height !== undefined ? options.height : 16;

  const parts: Buffer[] = [];

  // SOI
  parts.push(Buffer.from([0xff, 0xd8]));

  // Optional APP1 (Exif with GPS)
  if (options.addExif) {
    const exifData = Buffer.from('Exif\0\0II*\0\x08\0\0\0GPSInfo: 12.9716 N, 77.5946 E DeviceSerial #999', 'latin1');
    const app1Len = 2 + exifData.length;
    const app1Header = Buffer.alloc(4);
    app1Header[0] = 0xff;
    app1Header[1] = 0xe1;
    app1Header.writeUInt16BE(app1Len, 2);
    parts.push(Buffer.concat([app1Header, exifData]));
  }

  // DQT (Quantization Table)
  const dqt = Buffer.alloc(69);
  dqt[0] = 0xff;
  dqt[1] = 0xdb;
  dqt.writeUInt16BE(67, 2);
  dqt[4] = 0; // table 0
  for (let i = 5; i < 69; i++) dqt[i] = 16;
  parts.push(dqt);

  // SOF0 (Start of Frame: Baseline DCT)
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17, 2);
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // 3 components (YCbCr)
  // Component 1
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  // Component 2
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 0;
  // Component 3
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 0;
  parts.push(sof0);

  // DHT (Huffman Table)
  const dht = Buffer.from([
    0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01,
    0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02,
    0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b
  ]);
  parts.push(dht);

  // SOS (Start of Scan)
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x00,
    0x3f, 0x00, 0x7f, 0x00 // dummy entropy byte
  ]);
  parts.push(sos);

  // EOI
  parts.push(Buffer.from([0xff, 0xd9]));

  return Buffer.concat(parts);
}

/**
 * Creates a minimal valid 16x16 WebP image (Lossless VP8L or VP8X with EXIF).
 */
export function createValidWebp(options: { width?: number; height?: number; addExif?: boolean } = {}): Buffer {
  const width = options.width !== undefined ? options.width : 16;
  const height = options.height !== undefined ? options.height : 16;

  // Minimal 1x1 or 16x16 VP8L image bitstream
  // Signature 0x2F, followed by dimensions
  const vp8lData = Buffer.alloc(10);
  vp8lData[0] = 0x2f;
  const w = width - 1;
  const h = height - 1;
  vp8lData[1] = w & 0xff;
  vp8lData[2] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6);
  vp8lData[3] = (h >> 2) & 0xff;
  vp8lData[4] = ((h >> 10) & 0x0f);
  // Fill remainder with valid dummy transform/huffman bits
  vp8lData[5] = 0x00;
  vp8lData[6] = 0x00;
  vp8lData[7] = 0x00;
  vp8lData[8] = 0x00;
  vp8lData[9] = 0x00;

  if (options.addExif) {
    // WebP with VP8X header containing EXIF
    const exifData = Buffer.from('Exif\0\0GPS: 12.9716, 77.5946 Device: Galaxy-Tab', 'utf8');

    // VP8X chunk (10 bytes data)
    const vp8xData = Buffer.alloc(10);
    vp8xData[0] = 0x08; // bit 3 = EXIF flag
    const canvasW = width - 1;
    const canvasH = height - 1;
    vp8xData[4] = canvasW & 0xff;
    vp8xData[5] = (canvasW >> 8) & 0xff;
    vp8xData[6] = (canvasW >> 16) & 0xff;
    vp8xData[7] = canvasH & 0xff;
    vp8xData[8] = (canvasH >> 8) & 0xff;
    vp8xData[9] = (canvasH >> 16) & 0xff;

    // Build RIFF
    const vp8xPadded = (vp8xData.length + 1) & ~1;
    const vp8lPadded = (vp8lData.length + 1) & ~1;
    const exifPadded = (exifData.length + 1) & ~1;
    const totalPayload = 4 + (8 + vp8xPadded) + (8 + vp8lPadded) + (8 + exifPadded);

    const buf = Buffer.alloc(8 + totalPayload);
    buf.write('RIFF', 0, 4, 'ascii');
    buf.writeUInt32LE(totalPayload, 4);
    buf.write('WEBP', 8, 4, 'ascii');

    let offset = 12;
    // VP8X
    buf.write('VP8X', offset, 4, 'ascii');
    buf.writeUInt32LE(vp8xData.length, offset + 4);
    vp8xData.copy(buf, offset + 8);
    offset += 8 + vp8xPadded;

    // VP8L
    buf.write('VP8L', offset, 4, 'ascii');
    buf.writeUInt32LE(vp8lData.length, offset + 4);
    vp8lData.copy(buf, offset + 8);
    offset += 8 + vp8lPadded;

    // EXIF
    buf.write('EXIF', offset, 4, 'ascii');
    buf.writeUInt32LE(exifData.length, offset + 4);
    exifData.copy(buf, offset + 8);

    return buf;
  }

  // Simple VP8L WebP
  const payloadLen = 4 + 8 + ((vp8lData.length + 1) & ~1);
  const buf = Buffer.alloc(8 + payloadLen);
  buf.write('RIFF', 0, 4, 'ascii');
  buf.writeUInt32LE(payloadLen, 4);
  buf.write('WEBP', 8, 4, 'ascii');
  buf.write('VP8L', 12, 4, 'ascii');
  buf.writeUInt32LE(vp8lData.length, 16);
  vp8lData.copy(buf, 20);

  return buf;
}

