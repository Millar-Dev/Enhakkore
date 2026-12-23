import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../env';
import { canPublishPredictions } from '../services/predictions';
import { ApiError, route } from '../lib/http';
import { can, requireAuth, rightTo } from '../middleware/auth';
import { actionLimiter } from '../middleware/rateLimits';
import {
  UPLOAD_KINDS,
  UPLOAD_RULES,
  assertAllowed,
  assetBelongsTo,
  assetIdFor,
  baseUrlOf,
  fileStorage,
  type UploadKind,
} from '../services/storage';
import {
  UPLOAD_TICKET_HEADER,
  acceptLocalUpload,
  openLocalPrivateToken,
  openUploadTicket,
  readStored,
  uploadAlreadyStored,
  type OpenUploadTicket,
} from '../services/storage/local';
import { contentTypeFor } from '../services/storage/sniff';
import { contentTypeOf } from '../services/storage/db';

export const uploadsRouter = Router();

/**
 * Asking for an upload slot is cheap for us and expensive to abuse, so it is
 * limited per account rather than left open.
 */
const ticketLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: env.isProduction ? 60 : 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many uploads just now. Try again shortly.' } },
});

const ticketSchema = z.object({
  kind: z.enum(UPLOAD_KINDS),
  contentType: z.string().trim().min(3).max(100),
  bytes: z.number().int().nonnegative(),
});

/**
 * Issues permission to upload one file.
 *
 * The reply names the exact id the file must be stored under, which contains
 * the account's own id. Nothing about that id is taken from the browser, so an
 * upload cannot be aimed at another account's folder.
 */
uploadsRouter.post(
  '/ticket',
  requireAuth,
  ticketLimiter,
  route(async (req, res) => {
    const input = ticketSchema.parse(req.body);
    const kind = input.kind as UploadKind;

    // Only an operator submits business documents.
    if (kind === 'VERIFICATION_DOCUMENT' && !req.auth!.organizerId) {
      throw ApiError.forbidden('Only a tour operator account can upload verification documents.');
    }
    // Library media and receipts are for the team, by permission.
    // Explore editors upload listing photos without full media-library rights.
    if ((kind === 'MEDIA_IMAGE' || kind === 'MEDIA_VIDEO') && !rightTo(req.auth, 'media.create') && !(kind === 'MEDIA_IMAGE' && (rightTo(req.auth, 'places.create') || rightTo(req.auth, 'places.edit')))) {
      throw ApiError.forbidden('You do not have permission to add to the media library.');
    }
    if (kind === 'RECEIPT' && !can(req, 'finance.create') && !can(req, 'donations.create') && !can(req, 'bookings.edit')) {
      throw ApiError.forbidden('You do not have permission to upload receipts.');
    }

    if (kind === 'PREDICTION_IMAGE' && !(await canPublishPredictions(req))) {
      throw ApiError.forbidden('Only the predictions team can upload bet slips and prediction images.');
    }

    assertAllowed(kind, input.contentType, input.bytes);

    const storage = fileStorage();
    const ticket = storage.ticket(kind, assetIdFor(kind, req.auth!.id), baseUrlOf(req));
    res.json({ ...ticket, durable: storage.isDurable });
  }),
);

const confirmSchema = z.object({
  kind: z.enum(UPLOAD_KINDS),
  assetId: z.string().trim().min(8).max(200),
  version: z.string().trim().max(40),
  signature: z.string().trim().max(200),
  format: z.string().trim().max(10).optional(),
  bytes: z.number().int().nonnegative().optional(),
});

/**
 * Confirms an upload and returns its address.
 *
 * The browser never decides a file's URL: it reports what the provider said,
 * the provider's signature is checked here, and the address comes back from
 * this side. A public image is returned already sized and in a modern format,
 * so a phone photo does not reach visitors at its original weight.
 */
uploadsRouter.post(
  '/confirm',
  requireAuth,
  route(async (req, res) => {
    const input = confirmSchema.parse(req.body);
    const kind = input.kind as UploadKind;
    if (!assetBelongsTo(input.assetId, req.auth!.id, kind)) {
      throw ApiError.forbidden('That file belongs to another account.');
    }
    res.json(await fileStorage().verify(kind, input, baseUrlOf(req)));
  }),
);

/* ------------------------- Local adapter only ----------------------------- */

/**
 * Receiving a file while no Cloudinary account is configured. With credentials
 * set the browser uploads straight to Cloudinary and never reaches this.
 *
 * Everything that decides whether the file may be sent at all happens before
 * the server reads a byte of it, in this order:
 *
 *   1. this adapter is the one in use (otherwise: not found, nothing read);
 *   2. the request is from a signed-in, active account;
 *   3. that account has not been sending too many uploads;
 *   4. the upload ticket, sent in the `X-Upload-Ticket` header, is genuine,
 *      unexpired, issued for an upload, issued to this same account and not
 *      used before; the declared size is within the ticket's kind's limit;
 *      and there is memory to spare for it.
 *
 * Only then is the body read, and only up to the limit for the ticket's kind.
 * The file's own first bytes, not its label, then decide whether it is a
 * format that kind accepts.
 *
 * A request refused before its body is read is answered with
 * `Connection: close`, so the rest of what it was sending is never taken in.
 */

/** Room for the multipart wrapping around the file (boundaries, part headers, the file name). */
const FORM_OVERHEAD_BYTES = 16 * 1024;

/**
 * How many upload attempts one account may make to this adapter in ten minutes,
 * refused ones included, so guessing at tickets is slow. Matches the number of
 * tickets an account may ask for in the same time.
 */
const localUploadLimiter = actionLimiter(10 * 60 * 1000, env.isProduction ? 60 : 120, 'Too many uploads just now. Try again shortly.');

/**
 * Memory held by uploads being received. Each upload is held in memory until it
 * is stored, so the total in flight is capped (the hosting instance is small),
 * and one account may only send a few at once.
 */
const LOCAL_UPLOAD_MEMORY_BUDGET = 160 * 1024 * 1024;
const LOCAL_UPLOADS_PER_ACCOUNT = 3;
const inFlight = { bytes: 0, byAccount: new Map<string, number>() };

/** Reserves memory for one upload; returns a release function, or null when there is no room. */
export function reserveUploadMemory(accountId: string, bytes: number): (() => void) | null {
  const mine = inFlight.byAccount.get(accountId) ?? 0;
  if (mine >= LOCAL_UPLOADS_PER_ACCOUNT || inFlight.bytes + bytes > LOCAL_UPLOAD_MEMORY_BUDGET) return null;
  inFlight.bytes += bytes;
  inFlight.byAccount.set(accountId, mine + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlight.bytes -= bytes;
    const left = (inFlight.byAccount.get(accountId) ?? 1) - 1;
    if (left > 0) inFlight.byAccount.set(accountId, left);
    else inFlight.byAccount.delete(accountId);
  };
}

/**
 * Tickets already presented, by asset id, until they expire. A ticket is spent
 * the moment it is accepted, so two requests cannot share one; the stored file
 * check in `uploadAlreadyStored` covers tickets spent before a restart.
 */
const spentTickets = new Map<string, number>();
function spendTicket(assetId: string, expiresAt: number): boolean {
  const now = Date.now();
  for (const [id, until] of spentTickets) if (until < now) spentTickets.delete(id);
  if (spentTickets.has(assetId)) return false;
  spentTickets.set(assetId, expiresAt);
  return true;
}

/** Only for tests: forgets spent tickets and memory reservations, as a restart would. */
export function resetLocalUploadState(): void {
  spentTickets.clear();
  inFlight.bytes = 0;
  inFlight.byAccount.clear();
}

/** Step 1, and the default answer for anything refused before the body is read. */
function localAdapterOnly(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Connection', 'close');
  if (env.storage.provider !== 'local') return next(ApiError.notFound());
  next();
}

/** Step 4: the ticket, the declared size and the memory, all from the request's headers. */
const admitLocalUpload = route(async (req, res, next) => {
  if (!req.is('multipart/form-data')) {
    throw new ApiError(415, 'Send the file as multipart/form-data.', 'upload_format');
  }
  const ticket = openUploadTicket(req.get(UPLOAD_TICKET_HEADER) ?? '');
  if (!assetBelongsTo(ticket.assetId, req.auth!.id, ticket.kind)) {
    throw ApiError.forbidden('That upload ticket belongs to another account.');
  }

  const rule = UPLOAD_RULES[ticket.kind];
  const declared = req.get('content-length');
  const length = declared === undefined ? null : Number(declared);
  if (length !== null && (!Number.isFinite(length) || length < 0)) {
    throw ApiError.badRequest('The upload size is not valid.');
  }
  if (length !== null && length > rule.maxBytes + FORM_OVERHEAD_BYTES) {
    throw new ApiError(413, `That file is too large. The limit is ${Math.round(rule.maxBytes / (1024 * 1024))}MB.`, 'file_too_large');
  }

  const release = reserveUploadMemory(req.auth!.id, Math.min(length ?? rule.maxBytes, rule.maxBytes + FORM_OVERHEAD_BYTES));
  if (!release) {
    res.setHeader('Retry-After', '30');
    throw new ApiError(503, 'Too many uploads are being received just now. Try again in a moment.', 'upload_busy');
  }
  res.on('close', release);

  if (!spendTicket(ticket.assetId, ticket.expiresAt) || (await uploadAlreadyStored(ticket.kind, ticket.assetId))) {
    throw ApiError.conflict('That upload ticket has already been used. Start the upload again.', 'upload_used');
  }

  res.locals.uploadTicket = ticket;
  // Accepted: the body may now be read.
  res.removeHeader('Connection');
  next();
});

/** One receiver per kind, each limited to that kind's own size. */
const receivers = new Map<UploadKind, ReturnType<multer.Multer['single']>>();
function receiverFor(kind: UploadKind) {
  let receiver = receivers.get(kind);
  if (!receiver) {
    receiver = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: UPLOAD_RULES[kind].maxBytes, files: 1, fields: 4, fieldSize: 1024, parts: 6, headerPairs: 20 },
    }).single('file');
    receivers.set(kind, receiver);
  }
  return receiver;
}

/** Reads the body, within the ticket's kind's limits. */
function receiveWithinTicket(req: Request, res: Response, next: NextFunction) {
  const ticket = res.locals.uploadTicket as OpenUploadTicket;
  receiverFor(ticket.kind)(req, res, (error?: unknown) => {
    if (!error) return next();
    // Stop taking in whatever is left of an upload that has been refused.
    res.setHeader('Connection', 'close');
    if (error instanceof multer.MulterError) {
      const limit = Math.round(UPLOAD_RULES[ticket.kind].maxBytes / (1024 * 1024));
      return next(
        error.code === 'LIMIT_FILE_SIZE'
          ? new ApiError(413, `That file is too large. The limit is ${limit}MB.`, 'file_too_large')
          : ApiError.unprocessable('Send one file, under the name "file", and nothing else.', 'upload_incomplete'),
      );
    }
    // A form cut off or garbled on the way (the sender gave up, or sent nonsense).
    if (error instanceof Error && /unexpected end of form|malformed|boundary not found|aborted/i.test(error.message)) {
      return next(ApiError.badRequest('The upload did not arrive complete. Try again.'));
    }
    next(error);
  });
}

uploadsRouter.post(
  '/local',
  localAdapterOnly,
  requireAuth,
  localUploadLimiter,
  admitLocalUpload,
  receiveWithinTicket,
  route(async (req, res) => {
    const ticket = res.locals.uploadTicket as OpenUploadTicket;
    const file = req.file;
    if (!file) {
      throw ApiError.unprocessable('A file and an upload ticket are both required.', 'upload_incomplete');
    }
    // The file's own bytes decide what it is; the browser's label is only kept
    // when it names the same container the bytes show.
    const contentType = contentTypeFor(ticket.kind, file.buffer, file.mimetype);
    if (!contentType) {
      throw ApiError.unprocessable('That file is not one of the types accepted here, whatever its name says.', 'file_type');
    }

    const stored = await acceptLocalUpload(ticket, { bytes: file.buffer, contentType });
    // Deliberately the same field names Cloudinary replies with, so the
    // website's upload code does not branch on which adapter is in use.
    res.status(201).json({
      public_id: stored.assetId,
      version: stored.version,
      signature: stored.signature,
      format: stored.format,
      bytes: stored.bytes,
    });
  }),
);

/**
 * Serves one private file against a short-lived link. The link is issued only
 * after a route has checked who is asking; holding it is the permission, and
 * it stops working within minutes.
 */
uploadsRouter.get(
  '/file/:token',
  route(async (req, res) => {
    // Served whichever provider is active: files uploaded before Cloudinary was
    // connected stay here. The signed, short-lived token is the permission.
    const { file, key, format } = openLocalPrivateToken(req.params.token!);
    res.type(contentTypeOf(format));
    // Never let a browser or proxy keep a copy of someone's business papers.
    res.setHeader('Cache-Control', 'no-store, private');
    if (fs.existsSync(file)) return void fs.createReadStream(file).pipe(res);
    const stored = await readStored(key);
    if (!stored) throw ApiError.notFound('That file is no longer available.');
    res.send(stored.bytes);
  }),
);
