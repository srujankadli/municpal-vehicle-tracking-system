import { Request, Response, NextFunction } from 'express';

export interface UploadedFile {
  fieldName: string;
  originalFilename: string;
  mimeType: string;
  buffer: Buffer;
  size: number;
}

declare global {
  namespace Express {
    interface Request {
      file?: UploadedFile;
    }
  }
}

const MAX_TOTAL_BODY_SIZE = 10 * 1024 * 1024; // 10 MB envelope
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB file size limit
const MAX_FIELD_COUNT = 30; // Max non-file form fields
const MAX_FIELD_NAME_LENGTH = 128; // Max characters in field name
const MAX_FIELD_VALUE_SIZE = 64 * 1024; // 64 KB per text field
const MAX_PART_HEADER_SIZE = 8192; // 8 KB max part headers

export function parseMultipartFormData(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const contentType = req.headers['content-type'];
  if (!contentType || !contentType.toLowerCase().includes('multipart/form-data')) {
    next();
    return;
  }

  const boundaryMatch = contentType.match(/boundary=([^;]+)/i);
  if (!boundaryMatch) {
    res.status(400).json({
      error: {
        code: 'INVALID_MULTIPART_BOUNDARY',
        message: 'Multipart boundary missing from Content-Type header.',
      },
    });
    return;
  }

  const boundary = boundaryMatch[1].replace(/^["']|["']$/g, '').trim();
  const delimiter = Buffer.from(`--${boundary}`);
  const closeDelimiter = Buffer.from(`--${boundary}--`);

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  req.on('data', (chunk: Buffer) => {
    if (res.headersSent) return;
    totalBytes += chunk.length;
    if (totalBytes > MAX_TOTAL_BODY_SIZE) {
      req.destroy();
      res.status(413).json({
        error: {
          code: 'FILE_TOO_LARGE',
          message: `Multipart request exceeds maximum allowable payload of 10 MB.`,
        },
      });
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (res.headersSent) return;

    try {
      const fullBuffer = Buffer.concat(chunks);
      const parsed = parseMultipartBuffer(fullBuffer, delimiter, closeDelimiter);

      req.body = req.body || {};
      for (const [key, val] of Object.entries(parsed.fields)) {
        req.body[key] = val;
      }
      if (parsed.file) {
        if (parsed.file.size > MAX_FILE_SIZE) {
          res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message: `Evidence file exceeds maximum size limit of 5 MB (size: ${parsed.file.size} bytes).`,
            },
          });
          return;
        }
        req.file = parsed.file;
      }

      next();
    } catch (err: any) {
      const isTooLarge = err.message?.includes('exceeds maximum size');
      res.status(isTooLarge ? 413 : 400).json({
        error: {
          code: isTooLarge ? 'FILE_TOO_LARGE' : 'MALFORMED_MULTIPART_DATA',
          message: err.message || 'Failed to parse multipart/form-data payload.',
        },
      });
    }
  });

  req.on('error', (err) => {
    if (!res.headersSent) {
      res.status(400).json({
        error: {
          code: 'MULTIPART_STREAM_ERROR',
          message: err.message || 'Stream error reading multipart request.',
        },
      });
    }
  });
}

function parseMultipartBuffer(
  buffer: Buffer,
  delimiter: Buffer,
  _closeDelimiter: Buffer
): { fields: Record<string, string>; file?: UploadedFile } {
  const fields: Record<string, string> = Object.create(null);
  let file: UploadedFile | undefined;

  let offset = 0;

  while (offset < buffer.length) {
    const delimIdx = buffer.indexOf(delimiter, offset);
    if (delimIdx === -1) break;

    offset = delimIdx + delimiter.length;

    // Check for closing delimiter '--'
    if (buffer[offset] === 0x2d && buffer[offset + 1] === 0x2d) {
      break; // End of parts
    }

    // Skip \r\n after boundary
    if (buffer[offset] === 0x0d && buffer[offset + 1] === 0x0a) {
      offset += 2;
    }

    // Find end of headers (\r\n\r\n)
    const headerEndIdx = buffer.indexOf(Buffer.from('\r\n\r\n'), offset);
    if (headerEndIdx === -1) break;

    if (headerEndIdx - offset > MAX_PART_HEADER_SIZE) {
      throw new Error(`Multipart part header exceeds allowable maximum of ${MAX_PART_HEADER_SIZE} bytes.`);
    }

    const headerStr = buffer.slice(offset, headerEndIdx).toString('utf8');
    offset = headerEndIdx + 4; // Start of part body

    // Find next boundary
    const nextBoundaryIdx = buffer.indexOf(delimiter, offset);
    if (nextBoundaryIdx === -1) break;

    // Body ends before \r\n prior to next boundary
    let bodyEndIdx = nextBoundaryIdx;
    if (buffer[bodyEndIdx - 2] === 0x0d && buffer[bodyEndIdx - 1] === 0x0a) {
      bodyEndIdx -= 2;
    }

    const partBuffer = buffer.slice(offset, bodyEndIdx);
    offset = nextBoundaryIdx;

    // Parse headers
    const headerLines = headerStr.split('\r\n');
    let fieldName = '';
    let filename = '';
    let mimeType = 'application/octet-stream';

    for (const line of headerLines) {
      const lower = line.toLowerCase();
      if (lower.startsWith('content-disposition:')) {
        const nameMatch = line.match(/name="([^"]+)"/i);
        if (nameMatch) fieldName = nameMatch[1];
        const fnMatch = line.match(/filename="([^"]+)"/i);
        if (fnMatch) filename = fnMatch[1];
      } else if (lower.startsWith('content-type:')) {
        const parts = line.split(':');
        if (parts.length > 1) {
          mimeType = parts[1].trim();
        }
      }
    }

    // Prototype pollution defense
    if (fieldName === '__proto__' || fieldName === 'constructor' || fieldName === 'prototype') {
      continue;
    }

    if (fieldName.length > MAX_FIELD_NAME_LENGTH) {
      throw new Error(`Multipart field name exceeds allowable limit of ${MAX_FIELD_NAME_LENGTH} characters.`);
    }

    if (filename) {
      if (file) {
        throw new Error('Multiple file uploads in a single multipart request are not permitted.');
      }
      if (partBuffer.length > MAX_FILE_SIZE) {
        throw new Error(`Evidence file exceeds maximum size limit of 5 MB (size: ${partBuffer.length} bytes).`);
      }
      file = {
        fieldName: fieldName || 'file',
        originalFilename: filename,
        mimeType,
        buffer: partBuffer,
        size: partBuffer.length,
      };
    } else if (fieldName) {
      if (fields[fieldName] !== undefined) {
        throw new Error(`Duplicate or ambiguous form field "${fieldName}" is not permitted.`);
      }
      if (Object.keys(fields).length >= MAX_FIELD_COUNT) {
        throw new Error(`Exceeded maximum permitted form fields (${MAX_FIELD_COUNT}).`);
      }
      if (partBuffer.length > MAX_FIELD_VALUE_SIZE) {
        throw new Error(`Multipart field value exceeds ${MAX_FIELD_VALUE_SIZE / 1024} KB limit.`);
      }
      fields[fieldName] = partBuffer.toString('utf8');
    }
  }

  return { fields, file };
}

