import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';
import { Errors } from '../../lib/errors.js';
import { createOptionalAuth, createRequireAuth } from '../../plugins/auth.js';
import { lostFoundPhoneError, normalizeLostFoundPhone } from '../../../shared/lost-found-phone.js';
import { registerCollaboratorRoutes } from './collaborators.routes.js';
import { registerMarketplaceRoutes } from './marketplace.routes.js';
import { getMatchMessages, getReportConversations } from './match-messages.js';
import { contactLostFoundReporter, contactMatchedReporter, createLostFoundReport, removeLostFoundReport, resolveLostFoundReport, updateLostFoundMatchStatus } from './utilities.service.js';

const lostFoundPath = '/api/v1/utilities/lost-found';
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
const maxPhotoBytes = 5 * 1024 * 1024;
const contactPhone = z.string().max(32).transform((input, ctx) => {
  const phone = normalizeLostFoundPhone(input);
  if (phone) return phone;
  ctx.addIssue({ code: 'custom', message: lostFoundPhoneError });
  return z.NEVER;
});

function photoStorage() {
  return getSupabaseAdmin().storage.from(env.SUPABASE_STORAGE_BUCKET);
}

function isReportPhoto(path: string | null, userId: string): path is string {
  const prefix = `lost-found/${userId}/`;
  return Boolean(path?.startsWith(prefix) && /^[a-zA-Z0-9_-]+\.(jpe?g|png|webp)$/i.test(path.slice(prefix.length)));
}

function publicReport<T extends { id: string; reporterId: string; imageUrl: string | null; reporterPhone: string | null }>(item: T) {
  const { reporterPhone, ...report } = item;
  return {
    ...report,
    imageUrl: isReportPhoto(item.imageUrl, item.reporterId) ? `${lostFoundPath}/${item.id}/photo` : item.imageUrl,
    hasContactPhone: Boolean(reporterPhone),
  };
}

export async function registerUtilitiesRoutes(app: FastifyInstance): Promise<void> {
  const requireAuth = createRequireAuth();
  const optionalAuth = createOptionalAuth();
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: lostFoundPath,
    preHandler: [optionalAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Search and filter lost & found reports',
      security: [],
      querystring: z.object({
        kind: z.enum(['LOST', 'FOUND']).optional(),
        status: z.enum(['OPEN', 'MATCHED', 'RESOLVED']).optional(),
        category: z.string().trim().max(50).optional(),
        q: z.string().trim().max(120).optional(),
        mine: z.enum(['true', 'false']).optional(),
        match: z.uuid().optional(),
        report: z.uuid().optional(),
        post: z.uuid().optional(),
      }),
    },
    handler: async (request, reply) => {
      const { kind, status, category, q, mine, match, report, post } = request.query;
      const userId = request.currentUser?.id;
      const onlyMine = mine === 'true' || Boolean(match || report);
      if (onlyMine && !userId) throw Errors.unauthorized();
      reply.header('Cache-Control', 'private, no-store');
      const items = await getPrisma().lostFoundItem.findMany({
        where: {
          id: report ?? post,
          reporterId: onlyMine ? userId : undefined,
          kind,
          status,
          category: category?.toUpperCase(),
          OR: match ? [
            { lostMatches: { some: { id: match } } },
            { foundMatches: { some: { id: match } } },
          ] : q ? [
            { title: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
            { locationNote: { contains: q, mode: 'insensitive' } },
          ] : undefined,
        },
        include: {
          building: { select: { id: true, code: true, name: true } },
          reporter: { select: { id: true, fullName: true } },
          _count: {
            select: {
              lostMatches: { where: { status: 'PENDING' } },
              foundMatches: { where: { status: 'PENDING' } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      return {
        items: items.map(({ _count, ...item }) => ({
          ...publicReport(item), ...(item.reporterId === userId ? { pendingMatches: _count.lostMatches + _count.foundMatches } : {}),
        })),
      };
    },
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath,
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Post a lost or found item and alert both reporters when a possible match is found',
      body: z.object({
        kind: z.enum(['LOST', 'FOUND']),
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().min(5).max(800),
        category: z.string().trim().min(2).max(50),
        buildingId: z.string().uuid().optional(),
        locationNote: z.string().trim().max(200).optional(),
        reporterPhone: contactPhone,
        imageUrl: z.url({ protocol: /^https?$/ }).optional(),
        imagePath: z.string().max(220).optional(),
        occurredAt: z.string().datetime().optional(),
      }),
    },
    handler: async (request, reply) => {
      const { occurredAt, imagePath, imageUrl, ...report } = request.body;
      const reporterId = request.currentUser!.id;
      if (imagePath !== undefined) {
        if (imageUrl || !isReportPhoto(imagePath, reporterId)) {
          throw Errors.badRequest('Choose one photo uploaded by this account.');
        }
        const { data, error } = await photoStorage().info(imagePath);
        if (error || !data) throw Errors.badRequest('Could not verify the uploaded photo. Upload the photo again.');
        if (!photoTypes.includes((data.contentType ?? '').toLowerCase())) {
          throw Errors.badRequest('Photo must be a JPEG, PNG, or WebP image.');
        }
        if (!data.size || data.size > maxPhotoBytes) throw Errors.badRequest('Photo must be no larger than 5 MB.');
      }
      const result = await createLostFoundReport({
        ...report,
        imageUrl: imagePath ?? imageUrl,
        reporterId,
        occurredAt: occurredAt ? new Date(occurredAt) : undefined,
      });
      reply.code(201);
      return { ...result, item: publicReport(result.item) };
    },
  });

  typed.route({
    method: 'GET',
    url: lostFoundPath + '/:id/phone',
    preHandler: [requireAuth],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: {
      tags: ['Utilities'],
      summary: 'Copy a contact number from an active Lost & Found report',
      params: z.object({ id: z.uuid() }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const report = await getPrisma().lostFoundItem.findUnique({
        where: { id: request.params.id },
        select: { status: true, reporterPhone: true },
      });
      if (!report?.reporterPhone || report.status === 'RESOLVED') throw Errors.notFound('Report contact number');
      return { phone: report.reporterPhone };
    },
  });

  typed.route({
    method: 'PATCH',
    url: lostFoundPath + '/:id/phone',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Set the contact phone for your own active Lost & Found report',
      params: z.object({ id: z.uuid() }),
      body: z.object({ reporterPhone: contactPhone }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const result = await getPrisma().lostFoundItem.updateMany({
        where: { id: request.params.id, reporterId: request.currentUser!.id, status: { in: ['OPEN', 'MATCHED'] } },
        data: { reporterPhone: request.body.reporterPhone },
      });
      if (!result.count) throw Errors.notFound('Your active Lost & Found report');
      return { hasContactPhone: true };
    },
  });

  typed.route({
    method: 'GET',
    url: lostFoundPath + '/:id/photo',
    schema: {
      tags: ['Utilities'],
      summary: 'Open a photo attached to a Lost & Found report',
      security: [],
      params: z.object({ id: z.uuid() }),
    },
    handler: async (request, reply) => {
      const report = await getPrisma().lostFoundItem.findUnique({
        where: { id: request.params.id },
        select: { reporterId: true, imageUrl: true },
      });
      if (!report || !isReportPhoto(report.imageUrl, report.reporterId)) throw Errors.notFound('Report photo');
      const { data, error } = await photoStorage().createSignedUrl(report.imageUrl, 60);
      if (error || !data) throw Errors.serviceUnavailable('Unable to open the report photo.');
      return reply.header('Cache-Control', 'no-store').redirect(data.signedUrl);
    },
  });

  typed.route({
    method: 'GET',
    url: lostFoundPath + '/:id/matches',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'View automatic match candidates for your own lost or found report',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const { id } = request.params;
      const item = await prisma.lostFoundItem.findUnique({ where: { id }, select: { reporterId: true } });
      if (!item) throw Errors.notFound('Lost & Found report');
      if (item.reporterId !== request.currentUser!.id) throw Errors.forbidden('Only the reporter can view item matches.');
      reply.header('Cache-Control', 'private, no-store');
      const matches = await prisma.lostFoundMatch.findMany({
        where: { OR: [{ lostItemId: id }, { foundItemId: id }] },
        include: {
          lostItem: { include: { reporter: { select: { id: true, fullName: true } } } },
          foundItem: { include: { reporter: { select: { id: true, fullName: true } } } },
        },
        orderBy: { score: 'desc' },
      });
      const messages = await getMatchMessages(matches);
      return { matches: matches.map((match) => ({
        ...match, lostItem: publicReport(match.lostItem), foundItem: publicReport(match.foundItem),
        messages: messages.get(match.id) ?? [],
      })) };
    },
  });

  typed.route({
    method: 'PATCH',
    url: lostFoundPath + '/matches/:matchId',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Confirm or dismiss a lost & found automatic match',
      params: z.object({ matchId: z.string().uuid() }),
      body: z.object({ status: z.enum(['CONFIRMED', 'DISMISSED']) }),
    },
    handler: async (request) => ({
      match: await updateLostFoundMatchStatus({
        matchId: request.params.matchId,
        userId: request.currentUser!.id,
        status: request.body.status,
      }),
    }),
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath + '/matches/:matchId/contact',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Send or reply privately in a Lost & Found match',
      params: z.object({ matchId: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500), requestId: z.uuid().optional() }),
    },
    handler: async (request, reply) => {
      const result = await contactMatchedReporter(request.params.matchId, request.currentUser!, request.body.message, request.body.requestId);
      reply.code(result.alreadySent ? 200 : 201);
      return result;
    },
  });

  typed.route({
    method: 'GET',
    url: lostFoundPath + '/:id/contact',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Read private conversations on a report as its owner or as a participant',
      params: z.object({ id: z.uuid() }),
    },
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const report = await getPrisma().lostFoundItem.findUnique({
        where: { id: request.params.id }, select: { id: true, reporterId: true },
      });
      if (!report) throw Errors.notFound('Lost & Found report');
      return { conversations: await getReportConversations(report, request.currentUser!.id) };
    },
  });

  typed.route({
    method: 'POST',
    url: lostFoundPath + '/:id/contact',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Send a message and your verified email privately to the item reporter',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500), claimantId: z.uuid().optional(), requestId: z.uuid().optional() }),
    },
    handler: async (request, reply) => {
      const { message, ...options } = request.body;
      const result = await contactLostFoundReporter(request.params.id, request.currentUser!, message, options);
      reply.code(result.alreadySent ? 200 : 201);
      return result;
    },
  });

  typed.route({
    method: 'PATCH',
    url: lostFoundPath + '/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Mark your own lost or found report resolved',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ status: z.literal('RESOLVED') }),
    },
    handler: async (request) => ({
      item: publicReport(await resolveLostFoundReport(request.params.id, request.currentUser!.id)),
    }),
  });

  typed.route({
    method: 'DELETE',
    url: lostFoundPath + '/:id',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Remove your own resolved Lost & Found report',
      params: z.object({ id: z.uuid() }),
    },
    handler: async (request) => {
      const report = await removeLostFoundReport(request.params.id, request.currentUser!.id);
      if (isReportPhoto(report.imageUrl, report.reporterId)) {
        try {
          const { error } = await photoStorage().remove([report.imageUrl]);
          if (error) request.log.warn({ err: error }, 'Could not remove Lost & Found photo');
        } catch (error) {
          request.log.warn({ err: error }, 'Could not remove Lost & Found photo');
        }
      }
      return { removed: true };
    },
  });

  registerMarketplaceRoutes(app, requireAuth, optionalAuth);
  registerCollaboratorRoutes(app, requireAuth, optionalAuth);

  // Supabase Storage Signed Upload URL
  // --------------------------------------------------------------------------
  typed.route({
    method: 'POST',
    url: '/api/v1/utilities/storage/signed-upload',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Generate a Supabase Storage signed upload URL for item photos or shared notes PDFs',
      body: z.object({
        folder: z.enum(['lost-found', 'marketplace', 'notes', 'blueprints', 'hostel']),
        fileName: z.string().min(3).max(120),
      }).superRefine((body, context) => {
        if ((body.folder === 'hostel' || body.folder === 'lost-found') && !/\.(jpe?g|png|webp)$/i.test(body.fileName)) {
          context.addIssue({
            code: 'custom',
            path: ['fileName'],
            message: 'Photos must be JPEG, PNG, or WebP images.',
          });
        }
        if (body.folder === 'notes' && !/\.(pdf|pptx?|docx?|xlsx?|txt|md|csv)$/i.test(body.fileName)) {
          context.addIssue({
            code: 'custom',
            path: ['fileName'],
            message: 'Notes files must be PDF, PPT, PPTX, DOC, DOCX, XLS, XLSX, TXT, MD, or CSV.',
          });
        }
      }),
    },
    handler: async (request) => {
      const supabase = getSupabaseAdmin();
      const safeFile = request.body.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const fileKey = request.body.folder === 'lost-found' || request.body.folder === 'hostel'
        ? randomUUID() + safeFile.slice(safeFile.lastIndexOf('.')).toLowerCase()
        : `${Date.now()}-${safeFile}`;
      const objectPath = `${request.body.folder}/${request.currentUser!.id}/${fileKey}`;

      const { data, error } = await supabase.storage
        .from(env.SUPABASE_STORAGE_BUCKET)
        .createSignedUploadUrl(objectPath);

      if (error || !data) {
        throw Errors.serviceUnavailable(error?.message ?? 'Unable to generate signed upload URL');
      }

      return {
        bucket: env.SUPABASE_STORAGE_BUCKET,
        path: objectPath,
        signedUrl: data.signedUrl,
        token: data.token,
        ...(request.body.folder === 'hostel' || request.body.folder === 'lost-found'
          ? {
              uploadConstraints: {
                maxBytes: maxPhotoBytes,
                allowedContentTypes: photoTypes,
              },
            }
          : {}),
      };
    },
  });
}
