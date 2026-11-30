import { PrismaService } from '../prisma/prisma.service';

export async function userCanViewAll(
  prisma: PrismaService,
  userId: string,
): Promise<boolean> {
  const links = await prisma.userRole.findMany({
    where: { userId },
    select: {
      role: {
        select: {
          permissions: { select: { permission: { select: { code: true } } } },
        },
      },
    },
  });
  return links.some((l) =>
    l.role.permissions.some((p) => p.permission.code === 'project.view_all'),
  );
}
