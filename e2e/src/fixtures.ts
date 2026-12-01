import crypto from 'node:crypto';
import type {
  AuthResponse,
  PublicUser,
  RoleCode,
  UserView,
} from './contracts.js';
import { ApiClient, ApiError } from './http.js';

export const RUN_ID = crypto
  .randomUUID()
  .replace(/-/g, '')
  .slice(0, 6)
  .toLowerCase();

let seq = 0;

function nextSeq(): number {
  seq += 1;
  return seq;
}

export function uniqueUsername(prefix = 'e2e'): string {
  const safePrefix =
    prefix.replace(/[^a-zA-Z0-9_]/g, '').replace(/^_+/, '') || 'e2e';
  const suffix = `_${RUN_ID}_${nextSeq()}`;
  const maxPrefixLen = Math.max(1, 32 - suffix.length);
  const candidate = `${safePrefix.slice(0, maxPrefixLen)}${suffix}`;
  return candidate.length >= 3 ? candidate : `u${candidate}`.slice(0, 32);
}

export function uniqueStudentNo(): string {
  const id = `E2E${RUN_ID}${nextSeq()}`;
  return id.replace(/[^A-Za-z0-9]/g, '').slice(0, 32);
}

export function uniqueEmail(prefix = 'e2e'): string {
  return `${uniqueUsername(prefix)}@e2e.local`;
}

export function defaultPassword(): string {
  return 'E2ePass123';
}

export function uniqueLabel(prefix = 'e2e'): string {
  return `${prefix}-${RUN_ID}-${nextSeq()}`;
}

export class CleanupRegistry {
  private readonly tasks: Array<() => Promise<void> | void> = [];

  register(fn: () => Promise<void> | void): void {
    this.tasks.push(fn);
  }

  registerUserDisable(
    adminClient: ApiClient,
    userId: string,
    protectedUserId?: string,
  ): void {
    this.register(async () => {
      if (protectedUserId && userId === protectedUserId) {
        throw new Error(`Refusing to disable protected user ${userId}`);
      }
      await adminClient.patch(`/users/${userId}`, { status: 'disabled' });
    });
  }

  registerUnassignDepartment(adminClient: ApiClient, userId: string): void {
    this.register(async () => {
      await adminClient.patch(`/users/${userId}`, { departmentId: null });
    });
  }

  registerDepartmentDelete(adminClient: ApiClient, deptId: string): void {
    this.register(async () => {
      try {
        await adminClient.delete(`/departments/${deptId}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  registerAnnouncementDelete(client: ApiClient, id: string): void {
    this.register(async () => {
      try {
        await client.delete(`/announcements/${id}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  registerPersonalTaskDelete(ownerClient: ApiClient, id: string): void {
    this.register(async () => {
      try {
        await ownerClient.delete(`/personal-tasks/${id}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  registerBountyClose(posterClient: ApiClient, id: string): void {
    this.register(async () => {
      try {
        await posterClient.post(`/bounties/${id}/close`);
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 400 || err.status === 404)
        ) {
          return;
        }
        throw err;
      }
    });
  }

  registerMilestoneDelete(ownerClient: ApiClient, id: string): void {
    this.register(async () => {
      try {
        await ownerClient.delete(`/milestones/${id}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  registerMemberRemove(
    ownerClient: ApiClient,
    projectId: string,
    userId: string,
  ): void {
    this.register(async () => {
      try {
        await ownerClient.delete(`/projects/${projectId}/members/${userId}`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return;
        throw err;
      }
    });
  }

  async runAll(): Promise<void> {
    const items = this.tasks.splice(0, this.tasks.length).reverse();
    for (const fn of items) {
      try {
        await fn();
      } catch (err) {
        console.warn('[e2e cleanup warning]', err);
      }
    }
  }
}

export interface BootstrappedAccount {
  user: PublicUser;
  auth: AuthResponse;
  client: ApiClient;
  password: string;
}

export interface BootstrappedUsers {
  teacher: BootstrappedAccount;
  labAdmin: BootstrappedAccount;
  labMember: BootstrappedAccount;
  user: BootstrappedAccount;
}

export async function createUserWithRoles(
  adminClient: ApiClient,
  roleCodes: RoleCode[],
  cleanup?: CleanupRegistry,
  opts?: { usernamePrefix?: string; departmentId?: string; password?: string },
): Promise<BootstrappedAccount> {
  const prefix = opts?.usernamePrefix ?? roleCodes[0] ?? 'e2e';
  const username = uniqueUsername(prefix);
  const studentNo = uniqueStudentNo();
  const email = `${username}@e2e.local`;
  const password = opts?.password ?? defaultPassword();

  const client = adminClient.fork();
  const auth = await client.register({
    username,
    email,
    studentNo,
    password,
  });

  if (cleanup) {
    cleanup.registerUserDisable(adminClient, auth.user.id);
  }

  const needsRoleUpdate =
    roleCodes.length !== 1 || roleCodes[0] !== 'user';
  if (needsRoleUpdate) {
    await adminClient.patch<UserView>(`/users/${auth.user.id}/roles`, {
      roleCodes,
    });
  }

  if (opts?.departmentId) {
    await adminClient.patch<UserView>(`/users/${auth.user.id}`, {
      departmentId: opts.departmentId,
    });
    if (cleanup) {
      cleanup.registerUnassignDepartment(adminClient, auth.user.id);
    }
  }

  const user = await client.me();
  return {
    user,
    auth: {
      ...auth,
      user,
    },
    client,
    password,
  };
}

export async function bootstrapUsers(
  adminClient: ApiClient,
  cleanup?: CleanupRegistry,
): Promise<BootstrappedUsers> {
  const teacher = await createUserWithRoles(adminClient, ['teacher'], cleanup, {
    usernamePrefix: 'tchr',
  });
  const labAdmin = await createUserWithRoles(
    adminClient,
    ['lab_admin'],
    cleanup,
    { usernamePrefix: 'ladm' },
  );
  const labMember = await createUserWithRoles(
    adminClient,
    ['lab_member'],
    cleanup,
    { usernamePrefix: 'lmem' },
  );
  const user = await createUserWithRoles(adminClient, ['user'], cleanup, {
    usernamePrefix: 'user',
  });

  return { teacher, labAdmin, labMember, user };
}
