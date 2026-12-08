import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { publishUtilityAlerts, saveUtilityAlert } from './utility-alerts.js';

const path = '/api/v1/utilities/collaborators';

export function registerCollaboratorRoutes(app: FastifyInstance, requireAuth: preHandlerAsyncHookHandler, optionalAuth: preHandlerAsyncHookHandler) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: 'GET',
    url: path,
    preHandler: [optionalAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Browse open project & hackathon collaborator posts or manage your own',
      security: [],
      querystring: z.object({
        domain: z.string().trim().max(50).optional(),
        skill: z.string().trim().max(80).optional(),
        q: z.string().trim().max(120).optional(),
        mine: z.enum(['true', 'false']).optional(),
      }),
    },
    handler: async (request, reply) => {
      const { domain, mine, q, skill } = request.query;
      const userId = request.currentUser?.id;
      if (mine === 'true' && !userId) throw Errors.unauthorized();
      reply.header('Cache-Control', 'private, no-store');
      const posts = await getPrisma().collaboratorPost.findMany({
        where: {
          isOpen: mine === 'true' ? undefined : true,
          authorId: mine === 'true' ? userId : undefined,
          domain: domain?.toUpperCase(),
          skillsNeeded: skill ? { has: skill } : undefined,
          OR: q ? [
            { title: { contains: q, mode: 'insensitive' } },
            { description: { contains: q, mode: 'insensitive' } },
            { domain: { contains: q, mode: 'insensitive' } },
          ] : undefined,
        },
        include: {
          author: { select: { id: true, fullName: true, branch: true } },
          _count: { select: { interests: true } },
          interests: userId ? { where: { userId }, select: { id: true }, take: 1 } : false,
        },
        orderBy: { createdAt: 'desc' },
      });
      return { posts: posts.map(({ interests, ...post }) => ({ ...post, hasApplied: Boolean(interests?.length) })) };
    },
  });

  typed.route({
    method: 'POST',
    url: path,
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Post a teammate or project collaborator request',
      body: z.object({
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().min(5).max(800),
        domain: z.string().trim().min(2).max(50),
        skillsNeeded: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
        teamSizeMax: z.number().int().min(2).max(20).default(4),
      }),
    },
    handler: async (request, reply) => {
      const post = await getPrisma().collaboratorPost.create({
        data: {
          ...request.body,
          authorId: request.currentUser!.id,
          domain: request.body.domain.toUpperCase(),
          skillsNeeded: [...new Map(request.body.skillsNeeded.map((skill) => [skill.toLowerCase(), skill])).values()],
        },
      });
      reply.code(201);
      return { post };
    },
  });

  typed.route({
    method: 'PATCH',
    url: path + '/:id/status',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Close or reopen your collaborator post',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ isOpen: z.boolean() }),
    },
    handler: async (request) => {
      const prisma = getPrisma();
      const post = await prisma.collaboratorPost.findUnique({ where: { id: request.params.id } });
      if (!post) throw Errors.notFound('Collaborator post');
      if (post.authorId !== request.currentUser!.id) throw Errors.forbidden('Only the author can update this post.');
      return { post: await prisma.collaboratorPost.update({
        where: { id: post.id },
        data: { isOpen: request.body.isOpen },
      }) };
    },
  });

  typed.route({
    method: 'GET',
    url: path + '/:id/interests',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Review responses to your own collaborator post',
      params: z.object({ id: z.string().uuid() }),
    },
    handler: async (request, reply) => {
      const prisma = getPrisma();
      const post = await prisma.collaboratorPost.findUnique({ where: { id: request.params.id } });
      if (!post) throw Errors.notFound('Collaborator post');
      if (post.authorId !== request.currentUser!.id) throw Errors.forbidden('Only the author can view responses.');
      reply.header('Cache-Control', 'private, no-store');
      const interests = await prisma.collaboratorInterest.findMany({
        where: { postId: post.id },
        include: { user: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return { interests };
    },
  });

  typed.route({
    method: 'POST',
    url: path + '/:id/interest',
    preHandler: [requireAuth],
    schema: {
      tags: ['Utilities'],
      summary: 'Express interest in joining a collaborator post (alerts post author)',
      params: z.object({ id: z.string().uuid() }),
      body: z.object({ message: z.string().trim().min(2).max(500), shareContact: z.boolean().default(false) }),
    },
    handler: async (request, reply) => {
      const { id } = request.params;
      const applicant = request.currentUser!;
      const { interest, alert } = await getPrisma().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM collaborator_posts WHERE id = ${id}::uuid FOR UPDATE`;
        const post = await tx.collaboratorPost.findUnique({ where: { id } });
        if (!post) throw Errors.notFound('Collaborator post');
        if (post.authorId === applicant.id) throw Errors.badRequest('You cannot apply to your own collaborator post.');

        const existing = await tx.collaboratorInterest.findUnique({
          where: { postId_userId: { postId: id, userId: applicant.id } },
        });
        if (existing) return { interest: existing, alert: null };
        if (!post.isOpen) throw Errors.notFound('Open collaborator post');

        const interest = await tx.collaboratorInterest.create({
          data: { postId: id, userId: applicant.id, message: request.body.message },
        });
        const replyDetails = request.body.shareContact ? `\nReply to: ${applicant.vitEmail}` : '';
        const alert = await saveUtilityAlert(tx, {
          userId: post.authorId,
          eventType: 'COLLABORATOR_INTEREST',
          title: `New teammate request: ${post.title}`,
          body: `${applicant.fullName}: ${interest.message}${replyDetails}`,
          reason: 'Response to your open collaborator post',
          payload: { postId: id, interestId: interest.id },
        });
        return { interest, alert };
      }, { isolationLevel: 'ReadCommitted' });

      if (alert) publishUtilityAlerts([alert]);
      reply.code(alert ? 201 : 200);
      return { interest };
    },
  });
}
