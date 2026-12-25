import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from '../env';
import { ApiError } from '../lib/http';
import { isTransactionConflict } from '../lib/txConflict';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(ApiError.notFound(`No route for ${req.method} ${req.path}`));
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof ZodError) {
    // Flatten into { field: message } so forms can highlight the exact input.
    const fieldErrors: Record<string, string> = {};
    for (const issue of error.issues) {
      const key = issue.path.join('.') || 'form';
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return res.status(422).json({
      error: { code: 'validation_error', message: 'Please check the highlighted fields.', fields: fieldErrors },
    });
  }

  // A badly encoded address (for example a stray % in a link): Express cannot read its parameters.
  if (error instanceof URIError && (error as URIError & { status?: number }).status === 400) {
    return res.status(400).json({ error: { code: 'bad_request', message: 'That address is not valid.' } });
  }

  if (error instanceof ApiError) {
    // Field-level problems from the admin forms, shaped like a ZodError's.
    if ((error.code === 'validation_error' || error.code === 'duplicate') && error.details && typeof error.details === 'object') {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, fields: error.details },
      });
    }
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
    });
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = (error.meta?.target as string[] | string | undefined) ?? '';
      const field = Array.isArray(target) ? target.join(', ') : String(target);
      return res.status(409).json({
        error: {
          code: 'duplicate',
          message: /slug/.test(field)
            ? 'Another item already uses that web address. Change the web address and save again.'
            : 'That record already exists.',
          ...(/slug/.test(field) ? { fields: { slug: 'Already in use.' } } : {}),
        },
      });
    }
    if (error.code === 'P2003') {
      return res.status(409).json({
        error: { code: 'in_use', message: 'This is still used by other records, so it cannot be removed. Archive it instead.' },
      });
    }
    if (error.code === 'P2025') {
      return res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } });
    }
  }

  // Lost a race at the database level (SQLite writer lock, PostgreSQL
  // serialization or deadlock) and nobody handled it: the failed statement or
  // transaction was not applied, so say "busy, try again" rather than
  // reporting a server fault.
  if (isTransactionConflict(error)) {
    res.setHeader('Retry-After', '1');
    return res.status(503).json({ error: { code: 'database_busy', message: 'We are busy saving another change. Please try again in a moment.' } });
  }

  // Anything reaching here is a bug. Log it in full, tell the client nothing.
  console.error('[api] unhandled error', error);
  return res.status(500).json({
    error: {
      code: 'server_error',
      message: 'Something went wrong on our side. Please try again.',
      ...(env.isProduction ? {} : { debug: error instanceof Error ? error.message : String(error) }),
    },
  });
}
