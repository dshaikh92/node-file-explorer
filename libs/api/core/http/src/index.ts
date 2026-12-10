import type { Request, Response, NextFunction } from 'express';
import type { ApiErrorResponse, Page } from '@file-explorer/shared/domain/files';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';
import { recordRequestFailure, responseRequestId } from './request-logging.ts';

export { logRequests, recordRequestFailure, responseRequestId } from './request-logging.ts';

const logger = createLogger('http');

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function errorResponse(
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
): void {
  const knownError = toApiError(error);
  if (response.destroyed || response.writableFinished) {
    if (!knownError || knownError.status >= 500) {
      logger.error('Request failed after response closed', {
        requestId: responseRequestId(response),
        ...errorFields(error),
      });
    }
    return;
  }

  if (response.headersSent) {
    recordRequestFailure(response, 'RESPONSE_FAILED', error);
    response.destroy();
    return;
  }

  const { status, code, message } =
    knownError ?? new ApiError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  recordRequestFailure(response, code, knownError ? undefined : error);
  response.status(status).json({ code, message } satisfies ApiErrorResponse);
}

function toApiError(error: unknown): ApiError | undefined {
  if (error instanceof ApiError) return error;
  if (error && typeof error === 'object' && 'type' in error) {
    switch (error.type) {
      case 'entity.parse.failed':
        return new ApiError(400, 'INVALID_JSON', 'Send a valid JSON body.');
      case 'request.aborted':
      case 'request.size.invalid':
        return new ApiError(400, 'INVALID_BODY', 'Send a complete request body.');
      case 'entity.too.large':
        return new ApiError(413, 'BODY_TOO_LARGE', 'The request body is too large.');
      case 'charset.unsupported':
        return new ApiError(
          415,
          'UNSUPPORTED_CHARSET',
          'Send JSON using a supported charset such as UTF-8.',
        );
      case 'encoding.unsupported':
        return new ApiError(
          415,
          'UNSUPPORTED_CONTENT_ENCODING',
          'Send JSON using a supported content encoding.',
        );
    }
  }
  if (error instanceof URIError) {
    return new ApiError(400, 'INVALID_URL', 'Use a valid URL.');
  }
  return undefined;
}

export const PAGE_SIZE = 50;

function encodeCursor(scope: string, last: string): string {
  return Buffer.from(JSON.stringify([scope, last])).toString('base64url');
}

export function readCursor(
  cursor: unknown,
  scope: string,
  validLast: (last: string) => boolean,
): string | null {
  if (cursor === undefined) return null;
  if (typeof cursor === 'string' && cursor.length <= 8192) {
    try {
      const decoded: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (
        Array.isArray(decoded) &&
        decoded.length === 2 &&
        decoded[0] === scope &&
        typeof decoded[1] === 'string' &&
        validLast(decoded[1]) &&
        cursor === encodeCursor(scope, decoded[1])
      ) {
        return decoded[1];
      }
    } catch {
      // Invalid encodings and invalid JSON use the same response.
    }
  }
  throw new ApiError(400, 'INVALID_CURSOR', 'Use a cursor from the same folder or search.');
}

export function toPage<T>(rows: T[], scope: string, key: (row: T) => string): Page<T> {
  const items = rows.slice(0, PAGE_SIZE);
  const nextCursor =
    rows.length > PAGE_SIZE ? encodeCursor(scope, key(items[PAGE_SIZE - 1])) : null;
  return { items, nextCursor };
}
