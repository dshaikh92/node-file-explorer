import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';

const logger = createLogger('http');
const requestIdHeader = 'X-Request-Id';
const failures = new WeakMap<
  Response,
  { errorCode: string; errorType?: string; causeCode?: string }
>();

export function recordRequestFailure(response: Response, errorCode: string, cause?: unknown): void {
  const details = cause === undefined ? undefined : errorFields(cause);
  failures.set(response, {
    errorCode,
    errorType: details?.errorType,
    causeCode: details?.errorCode,
  });
}

export function logRequests(request: Request, response: Response, next: NextFunction): void {
  const requestId = randomUUID();
  const start = performance.now();
  const isApi = /^\/api(?:\/|$)/i.test(request.path);
  response.setHeader(requestIdHeader, requestId);
  const context = (): {
    requestId: string;
    method: string;
    route: string | string[] | undefined;
    durationMs: number;
  } => {
    const path = (request.route as { path: string | string[] } | undefined)?.path;
    return {
      requestId,
      method: request.method,
      route: isApi ? '/api' + (typeof path === 'string' ? path : '/*') : path,
      durationMs: Math.round(performance.now() - start),
    };
  };

  response.once('finish', () => {
    const fields = { ...context(), status: response.statusCode, ...failures.get(response) };
    if (fields.route === '/api/ready' && fields.status === 503) {
      logger.warn('API not ready', fields);
    } else if (fields.status >= 500) {
      logger.error('Request failed', fields);
    } else if (isApi && fields.status >= 400) {
      logger.warn('Request rejected', fields);
    } else if (
      !isApi ||
      fields.route === '/api/health' ||
      fields.route === '/api/ready' ||
      fields.route === '/api/files/suggestions'
    ) {
      logger.debug('Request completed', fields);
    } else {
      logger.info('Request completed', fields);
    }
  });
  response.once('close', () => {
    if (response.writableFinished) return;
    const fields = { ...context(), ...failures.get(response) };
    if (fields.errorCode === 'RESPONSE_FAILED') logger.error('Response interrupted', fields);
    else logger.warn('Request disconnected', fields);
  });
  next();
}

export function responseRequestId(response: Response): string | undefined {
  const id = response.getHeader(requestIdHeader);
  return typeof id === 'string' ? id : undefined;
}
