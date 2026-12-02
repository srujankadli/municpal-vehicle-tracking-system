import crypto from 'crypto';

export interface ValidatedImage {
  originalBuffer: Buffer;
  sanitizedBuffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: '.jpg' | '.png' | '.webp';
  width: number;
  height: number;
  fileSizeBytes: number;
  sha256Hash: string;
  sanitizedSha256Hash: string;
  hasExifStripped: boolean;
}

export class ImageValidationError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number = 400) {
    super(message);
    this.name = 'ImageValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * IEEE 802.3 CRC32 Table & Calculator for PNG chunk validation.
 */
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function calculateCrc32(buf: Buffer, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export class ImageValidatorService {
  public static readonly MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
  public static readonly MAX_DIMENSION = 8192; // 8192x8192 max resolution
  public static readonly MIN_DIMENSION = 1;

  /**
   * Validates file size, file signature (magic bytes), decodes image structure,
   * verifies termination and dimensions, and produces an EXIF-stripped sanitized derivative.
   */
  public static validateAndSanitize(
    buffer: Buffer,
    declaredMimeType?: string
  ): ValidatedImage {
    if (!buffer || buffer.length === 0) {
      throw new ImageValidationError('EMPTY_FILE', 'Uploaded evidence file is empty.');
    }

    if (buffer.length > this.MAX_FILE_SIZE) {
      throw new ImageValidationError(
        'FILE_TOO_LARGE',
        `Evidence image exceeds maximum size of 5 MB (size: ${buffer.length} bytes).`,
        413
      );
    }

    // 1. Check for disguised executables, scripts, or non-images
    this.assertNoDisguisedExecutable(buffer);

    // 2. Identify image format by magic bytes
    const detectedFormat = this.detectMagicBytes(buffer);
    if (!detectedFormat) {
      throw new ImageValidationError(
        'UNSUPPORTED_IMAGE_FORMAT',
        'Only JPEG, PNG, and WebP images are permitted as compliance evidence.'
      );
    }

    // 3. Verify MIME type consistency if declared by multipart headers
    if (declaredMimeType) {
      const normalizedDeclared = declaredMimeType.trim().toLowerCase();
      if (normalizedDeclared !== detectedFormat.mimeType) {
        throw new ImageValidationError(
          'MIME_SIGNATURE_MISMATCH',
          `Declared MIME type "${declaredMimeType}" does not match file signature "${detectedFormat.mimeType}".`
        );
      }
    }

    // 4. Decode structural integrity, dimensions, and strip EXIF
    let decoded: {
      width: number;
      height: number;
      sanitizedBuffer: Buffer;
      hasExifStripped: boolean;
    };

    switch (detectedFormat.mimeType) {
      case 'image/jpeg':
        decoded = this.decodeAndSanitizeJpeg(buffer);
        break;
      case 'image/png':
        decoded = this.decodeAndSanitizePng(buffer);
        break;
      case 'image/webp':
        decoded = this.decodeAndSanitizeWebp(buffer);
        break;
    }

    // 5. Enforce dimension limits (min 1x1, max 8192x8192)
    if (
      decoded.width < this.MIN_DIMENSION ||
      decoded.height < this.MIN_DIMENSION ||
      decoded.width > this.MAX_DIMENSION ||
      decoded.height > this.MAX_DIMENSION
    ) {
      throw new ImageValidationError(
        'INVALID_IMAGE_DIMENSIONS',
        `Image dimensions ${decoded.width}x${decoded.height} exceed allowed limits (${this.MIN_DIMENSION}x${this.MIN_DIMENSION} to ${this.MAX_DIMENSION}x${this.MAX_DIMENSION}).`
      );
    }

    // 6. Compute cryptographic SHA-256 hashes
    const originalHash = crypto.createHash('sha256').update(buffer).digest('hex');
    const sanitizedHash = crypto.createHash('sha256').update(decoded.sanitizedBuffer).digest('hex');

    return {
      originalBuffer: buffer,
      sanitizedBuffer: decoded.sanitizedBuffer,
      mimeType: detectedFormat.mimeType,
      extension: detectedFormat.extension,
      width: decoded.width,
      height: decoded.height,
      fileSizeBytes: buffer.length,
      sha256Hash: originalHash,
      sanitizedSha256Hash: sanitizedHash,
      hasExifStripped: decoded.hasExifStripped,
    };
  }

  /**
   * Rejects known executable headers, shell scripts, and HTML/PHP wrappers.
   */
  private static assertNoDisguisedExecutable(buf: Buffer): void {
    if (buf.length < 4) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'File is too small to be a valid image.');
    }

    // DOS / PE executable (MZ)
    if (buf[0] === 0x4d && buf[1] === 0x5a) {
      throw new ImageValidationError('DISGUISED_EXECUTABLE', 'DOS/Windows executable header detected.');
    }

    // ELF executable
    if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
      throw new ImageValidationError('DISGUISED_EXECUTABLE', 'Linux ELF executable header detected.');
    }

    // Mach-O binary
    const machO = buf.readUInt32BE(0);
    if (machO === 0xfeedface || machO === 0xfeedfacf || machO === 0xcefaedfe || machO === 0xcffaedfe) {
      throw new ImageValidationError('DISGUISED_EXECUTABLE', 'Mach-O executable header detected.');
    }

    // Shebang or script tags
    const leadStr = buf.slice(0, 32).toString('ascii').toLowerCase();
    if (leadStr.startsWith('#!') || leadStr.includes('<?php') || leadStr.includes('<html') || leadStr.includes('<script')) {
      throw new ImageValidationError('DISGUISED_EXECUTABLE', 'Script or HTML tag detected in image header.');
    }
  }

  /**
   * Identifies file type by true magic bytes.
   */
  private static detectMagicBytes(buf: Buffer): {
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    extension: '.jpg' | '.png' | '.webp';
  } | null {
    // JPEG: 0xFF 0xD8 0xFF
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mimeType: 'image/jpeg', extension: '.jpg' };
    }

    // PNG: 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { mimeType: 'image/png', extension: '.png' };
    }

    // WebP: RIFF .... WEBP
    if (
      buf.length >= 12 &&
      buf.slice(0, 4).toString('ascii') === 'RIFF' &&
      buf.slice(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { mimeType: 'image/webp', extension: '.webp' };
    }

    return null;
  }

  /**
   * Decodes JPEG segments, verifies dimensions, confirms EOI termination,
   * and strips APP1 (Exif/GPS), APP2, APP13, and COM segments.
   */
  private static decodeAndSanitizeJpeg(buf: Buffer): {
    width: number;
    height: number;
    sanitizedBuffer: Buffer;
    hasExifStripped: boolean;
  } {
    let offset = 2; // Skip SOI (0xFF 0xD8)
    let width = 0;
    let height = 0;
    let hasEoi = false;
    let hasExifStripped = false;

    const sanitizedChunks: Buffer[] = [Buffer.from([0xff, 0xd8])];

    while (offset < buf.length) {
      if (buf[offset] !== 0xff) {
        // Unexpected byte without 0xFF prefix
        throw new ImageValidationError('MALFORMED_IMAGE', 'Malformed JPEG marker structure.');
      }

      // Skip fill bytes (consecutive 0xFF)
      while (offset < buf.length && buf[offset] === 0xff) {
        offset++;
      }

      if (offset >= buf.length) {
        throw new ImageValidationError('TRUNCATED_IMAGE', 'JPEG stream truncated before marker code.');
      }

      const marker = buf[offset++];

      // Standalone markers without length: RST0-RST7 (0xD0-0xD7), SOI (0xD8), EOI (0xD9)
      if (marker === 0xd9) {
        // EOI (End of Image)
        hasEoi = true;
        sanitizedChunks.push(Buffer.from([0xff, 0xd9]));
        break;
      }

      if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        sanitizedChunks.push(Buffer.from([0xff, marker]));
        continue;
      }

      if (offset + 2 > buf.length) {
        throw new ImageValidationError('TRUNCATED_IMAGE', 'JPEG segment length header truncated.');
      }

      const segmentLength = buf.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buf.length) {
        throw new ImageValidationError('TRUNCATED_IMAGE', 'JPEG segment length exceeds file boundary.');
      }

      const segmentDataStart = offset + 2;
      const segmentDataEnd = offset + segmentLength;

      // Check SOF markers for dimensions (SOF0: 0xC0, SOF1: 0xC1, SOF2: 0xC2, etc.)
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb);

      if (isSof) {
        if (segmentLength < 7) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'SOF segment too short.');
        }
        height = buf.readUInt16BE(segmentDataStart + 1);
        width = buf.readUInt16BE(segmentDataStart + 3);
      }

      // Check for Exif/GPS or metadata markers to strip:
      // APP1 (0xE1: Exif / XMP), APP2 (0xE2), APP13 (0xED: Photoshop / IPTC), COM (0xFE: Comments)
      const isMetadataSegment =
        marker === 0xe1 || marker === 0xe2 || marker === 0xed || marker === 0xfe;

      if (isMetadataSegment) {
        hasExifStripped = true;
      } else {
        // Retain standard image segments (SOF, DQT, DHT, DRI, etc.)
        sanitizedChunks.push(buf.slice(offset - 2, segmentDataEnd));
      }

      // If marker is SOS (Start of Scan: 0xDA), the entropy-coded scan data follows directly
      if (marker === 0xda) {
        // Search forward for EOI (0xFF 0xD9) in the remaining stream
        offset = segmentDataEnd;
        let scanEnd = -1;
        for (let i = offset; i < buf.length - 1; i++) {
          if (buf[i] === 0xff && buf[i + 1] === 0xd9) {
            scanEnd = i;
            break;
          }
        }
        if (scanEnd === -1) {
          throw new ImageValidationError('TRUNCATED_IMAGE', 'JPEG missing EOI (End of Image) marker.');
        }

        // Verify no extraneous or malicious trailing data follows the EOI marker
        if (scanEnd + 2 < buf.length) {
          const trailing = buf.slice(scanEnd + 2);
          const hasNonPadding = trailing.some((b) => b !== 0x00 && b !== 0xff);
          if (hasNonPadding) {
            throw new ImageValidationError('MALFORMED_IMAGE', 'Extraneous trailing payload detected after JPEG EOI marker.');
          }
        }

        sanitizedChunks.push(buf.slice(offset, scanEnd));
        sanitizedChunks.push(Buffer.from([0xff, 0xd9]));
        hasEoi = true;
        break;
      }

      offset = segmentDataEnd;
    }

    if (!hasEoi || width === 0 || height === 0) {
      throw new ImageValidationError('MALFORMED_OR_TRUNCATED_IMAGE', 'JPEG missing SOF dimensions or EOI marker.');
    }

    return {
      width,
      height,
      sanitizedBuffer: Buffer.concat(sanitizedChunks),
      hasExifStripped,
    };
  }

  /**
   * Decodes PNG chunks, verifies CRCs, dimensions, IDAT & IEND termination,
   * and strips eXIf, tEXt, zTXt, and iTXt metadata chunks.
   */
  private static decodeAndSanitizePng(buf: Buffer): {
    width: number;
    height: number;
    sanitizedBuffer: Buffer;
    hasExifStripped: boolean;
  } {
    let offset = 8; // Skip 8-byte PNG signature
    let width = 0;
    let height = 0;
    let hasIhdr = false;
    let hasIdat = false;
    let hasIend = false;
    let hasExifStripped = false;

    const sanitizedChunks: Buffer[] = [buf.slice(0, 8)];

    while (offset + 12 <= buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.slice(offset + 4, offset + 8).toString('ascii');
      const totalChunkLen = 12 + length;

      if (offset + totalChunkLen > buf.length) {
        throw new ImageValidationError('TRUNCATED_IMAGE', `PNG chunk "${type}" exceeds buffer boundary.`);
      }

      // Validate CRC32
      const expectedCrc = buf.readUInt32BE(offset + 8 + length);
      const computedCrc = calculateCrc32(buf, offset + 4, offset + 8 + length);
      if (expectedCrc !== computedCrc) {
        throw new ImageValidationError('MALFORMED_IMAGE', `PNG chunk "${type}" failed CRC integrity check.`);
      }

      if (type === 'IHDR') {
        if (length < 13) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'PNG IHDR chunk too short.');
        }
        hasIhdr = true;
        width = buf.readUInt32BE(offset + 8);
        height = buf.readUInt32BE(offset + 12);
        sanitizedChunks.push(buf.slice(offset, offset + totalChunkLen));
      } else if (type === 'IDAT') {
        hasIdat = true;
        sanitizedChunks.push(buf.slice(offset, offset + totalChunkLen));
      } else if (type === 'IEND') {
        hasIend = true;
        sanitizedChunks.push(buf.slice(offset, offset + totalChunkLen));
        if (offset + totalChunkLen < buf.length) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'Extraneous trailing payload detected after PNG IEND chunk.');
        }
        break;
      } else if (type === 'eXIf' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
        // Strip EXIF and textual metadata
        hasExifStripped = true;
      } else {
        // Retain other critical or rendering chunks (PLTE, tRNS, gAMA, sRGB, etc.)
        sanitizedChunks.push(buf.slice(offset, offset + totalChunkLen));
      }

      offset += totalChunkLen;
    }

    if (!hasIhdr || !hasIdat || !hasIend) {
      throw new ImageValidationError(
        'MALFORMED_OR_TRUNCATED_IMAGE',
        'PNG missing IHDR, IDAT, or IEND chunks.'
      );
    }

    return {
      width,
      height,
      sanitizedBuffer: Buffer.concat(sanitizedChunks),
      hasExifStripped,
    };
  }

  /**
   * Decodes WebP RIFF container and VP8 / VP8L / VP8X frames, verifies dimensions,
   * and strips EXIF / XMP chunks from extended WebP containers.
   */
  private static decodeAndSanitizeWebp(buf: Buffer): {
    width: number;
    height: number;
    sanitizedBuffer: Buffer;
    hasExifStripped: boolean;
  } {
    const fileSizeMinus8 = buf.readUInt32LE(4);
    if (fileSizeMinus8 + 8 > buf.length) {
      throw new ImageValidationError('TRUNCATED_IMAGE', 'WebP RIFF header size exceeds buffer.');
    }
    if (fileSizeMinus8 + 8 < buf.length) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'Extraneous trailing payload detected after WebP RIFF container.');
    }

    let offset = 12; // Skip RIFF (4) + Size (4) + WEBP (4)
    let width = 0;
    let height = 0;
    let hasExifStripped = false;
    let isVp8x = false;
    let vp8xChunkIndex = -1;

    interface WebPChunk {
      fourCc: string;
      data: Buffer;
    }
    const chunks: WebPChunk[] = [];

    while (offset + 8 <= buf.length) {
      const fourCc = buf.slice(offset, offset + 4).toString('ascii');
      const chunkSize = buf.readUInt32LE(offset + 4);
      const paddedSize = (chunkSize + 1) & ~1; // 2-byte alignment per RIFF spec

      if (offset + 8 + chunkSize > buf.length) {
        throw new ImageValidationError('TRUNCATED_IMAGE', `WebP chunk "${fourCc}" exceeds buffer length.`);
      }

      const chunkData = buf.slice(offset + 8, offset + 8 + chunkSize);

      if (fourCc === 'VP8 ') {
        if (chunkData.length < 10) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'VP8 chunk too short.');
        }
        // Start code check: 0x9D 0x01 0x2A
        if (chunkData[3] !== 0x9d || chunkData[4] !== 0x01 || chunkData[5] !== 0x2a) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'Invalid VP8 start code.');
        }
        width = chunkData.readUInt16LE(6) & 0x3fff;
        height = chunkData.readUInt16LE(8) & 0x3fff;
        chunks.push({ fourCc, data: chunkData });
      } else if (fourCc === 'VP8L') {
        if (chunkData.length < 5 || chunkData[0] !== 0x2f) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'Invalid VP8L lossless signature.');
        }
        const b1 = chunkData[1];
        const b2 = chunkData[2];
        const b3 = chunkData[3];
        const b4 = chunkData[4];
        width = 1 + (b1 | ((b2 & 0x3f) << 8));
        height = 1 + (((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)));
        chunks.push({ fourCc, data: chunkData });
      } else if (fourCc === 'VP8X') {
        isVp8x = true;
        if (chunkData.length < 10) {
          throw new ImageValidationError('MALFORMED_IMAGE', 'VP8X chunk too short.');
        }
        width = 1 + (chunkData[4] | (chunkData[5] << 8) | (chunkData[6] << 16));
        height = 1 + (chunkData[7] | (chunkData[8] << 8) | (chunkData[9] << 16));
        vp8xChunkIndex = chunks.length;
        chunks.push({ fourCc, data: Buffer.from(chunkData) }); // mutable copy
      } else if (fourCc === 'EXIF' || fourCc === 'XMP ') {
        hasExifStripped = true;
        // Skip EXIF and XMP chunks in sanitized output
      } else {
        chunks.push({ fourCc, data: chunkData });
      }

      offset += 8 + paddedSize;
    }

    if (width === 0 || height === 0) {
      throw new ImageValidationError('MALFORMED_OR_TRUNCATED_IMAGE', 'WebP missing valid VP8/VP8L/VP8X payload.');
    }

    // If VP8X had EXIF stripped, clear EXIF (bit 3) and XMP (bit 2) in VP8X flags byte
    if (isVp8x && hasExifStripped && vp8xChunkIndex >= 0) {
      const flags = chunks[vp8xChunkIndex].data[0];
      chunks[vp8xChunkIndex].data[0] = flags & ~(0x08 | 0x04);
    }

    // Reconstruct sanitized WebP buffer
    let totalPayloadSize = 4; // 'WEBP'
    for (const ch of chunks) {
      totalPayloadSize += 8 + ((ch.data.length + 1) & ~1);
    }

    const sanitizedBuf = Buffer.alloc(8 + totalPayloadSize);
    sanitizedBuf.write('RIFF', 0, 4, 'ascii');
    sanitizedBuf.writeUInt32LE(totalPayloadSize, 4);
    sanitizedBuf.write('WEBP', 8, 4, 'ascii');

    let outOffset = 12;
    for (const ch of chunks) {
      sanitizedBuf.write(ch.fourCc, outOffset, 4, 'ascii');
      sanitizedBuf.writeUInt32LE(ch.data.length, outOffset + 4);
      ch.data.copy(sanitizedBuf, outOffset + 8);
      outOffset += 8 + ch.data.length;
      if (ch.data.length % 2 !== 0) {
        sanitizedBuf[outOffset] = 0; // padding byte
        outOffset++;
      }
    }

    return {
      width,
      height,
      sanitizedBuffer: sanitizedBuf,
      hasExifStripped,
    };
  }
}

