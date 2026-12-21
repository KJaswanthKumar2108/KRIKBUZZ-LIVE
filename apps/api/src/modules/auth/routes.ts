import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { LoginRequestSchema, SignupRequestSchema, type UserDto } from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import { users } from '../../database/schema.js';
import { requireAuth, signJwt } from '../../middleware/auth.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/signup', async (request, reply) => {
    const parsed = SignupRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid signup payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.query.users.findFirst({
      where: eq(users.email, email),
    });

    if (existing) {
      return reply.code(409).send({
        error: 'Conflict',
        message: 'An account with this email already exists.',
      });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    // Public signup always assigns role = 'fan' regardless of any extra fields
    const [created] = await db
      .insert(users)
      .values({
        name: parsed.data.name,
        email,
        passwordHash,
        role: 'fan',
      })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
      });

    const userDto: UserDto = {
      id: created.id,
      name: created.name,
      email: created.email,
      role: created.role === 'admin' ? 'admin' : 'fan',
    };

    const token = signJwt(userDto);
    return reply.code(201).send({ token, user: userDto });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid login payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.query.users.findFirst({
      where: eq(users.email, email),
    });

    if (!existing) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password.',
      });
    }

    const valid = await bcrypt.compare(parsed.data.password, existing.passwordHash);
    if (!valid) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password.',
      });
    }

    const userDto: UserDto = {
      id: existing.id,
      name: existing.name,
      email: existing.email,
      role: existing.role === 'admin' ? 'admin' : 'fan',
    };

    const token = signJwt(userDto);
    return reply.code(200).send({ token, user: userDto });
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    return { user: request.user };
  });
}
