import { PrismaService } from '../prisma/prisma.service';
import { userCanViewAll } from './view-all';

interface RoleLink {
  role: {
    permissions: { permission: { code: string } }[];
  };
}

describe('userCanViewAll', () => {
  let findManyMock: jest.Mock<Promise<RoleLink[]>, [unknown]>;
  let prismaMock: PrismaService;

  beforeEach(() => {
    findManyMock = jest.fn<Promise<RoleLink[]>, [unknown]>();
    prismaMock = {
      userRole: { findMany: findManyMock },
    } as unknown as PrismaService;
  });

  it('returns true when user holds project.view_all in any role', async () => {
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'user.manage' } }] } },
      { role: { permissions: [{ permission: { code: 'project.view_all' } }] } },
    ]);

    await expect(userCanViewAll(prismaMock, 'u-1')).resolves.toBe(true);
    expect(findManyMock).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { code: true } } } },
          },
        },
      },
    });
  });

  it('returns false when user lacks project.view_all', async () => {
    findManyMock.mockResolvedValue([
      { role: { permissions: [{ permission: { code: 'task.manage' } }] } },
    ]);

    await expect(userCanViewAll(prismaMock, 'u-2')).resolves.toBe(false);
  });

  it('returns false when user has no roles', async () => {
    findManyMock.mockResolvedValue([]);

    await expect(userCanViewAll(prismaMock, 'u-3')).resolves.toBe(false);
  });
});
