import {
  type ArgumentsHost,
  type INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NextFunction, Request, Response } from 'express';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { PrismaService } from '../../prisma/prisma.service';
import { DocsController } from './docs.controller';

const jwt = new JwtService();

function accessSecret(): string {
  return process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me';
}

function hostFor(res: Response): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getResponse: () => res,
    }),
  } as ArgumentsHost;
}

/**
 * Swagger UI is mounted on GET /api/docs and is registered before controller
 * routes, so it would swallow every request. Unauthenticated callers still
 * receive Swagger HTML (next()). A bearer token is handled here and returns
 * the GitHub-linked project list as JSON.
 */
export function mountAuthenticatedDocsRoute(app: INestApplication): void {
  const docs = app.get(DocsController);
  const prisma = app.get(PrismaService);
  const filter = new HttpExceptionFilter();
  const http = app.getHttpAdapter();

  http.get('/api/docs', (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header) {
      next();
      return;
    }
    void serveAuthenticatedDocs(header, docs, prisma, filter, res);
  });
}

async function serveAuthenticatedDocs(
  header: string,
  docs: DocsController,
  prisma: PrismaService,
  filter: HttpExceptionFilter,
  res: Response,
): Promise<void> {
  try {
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw new UnauthorizedException('Unauthorized');
    let userId = '';
    let username = '';
    try {
      const payload = await jwt.verifyAsync<{
        sub?: string;
        username?: string;
      }>(match[1], { secret: accessSecret() });
      userId = payload.sub ?? '';
      username = payload.username ?? '';
    } catch {
      throw new UnauthorizedException('Unauthorized');
    }
    if (!userId) throw new UnauthorizedException('Unauthorized');
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, status: true },
    });
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('账号不可用');
    }
    const body = await docs.list({
      id: user.id,
      username: user.username || username,
    });
    res.json(body);
  } catch (err) {
    filter.catch(err, hostFor(res));
  }
}
