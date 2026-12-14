import { randomUUID } from 'node:crypto';
import type {
  OidcSubject,
  PendingLogin,
  PendingLoginRepository,
  SessionRecord,
  SessionRepository,
  TokenRecord,
  TokenRepository,
  UserRepository,
} from '../application/ports.ts';
import type { Role, User } from '../domain/user.ts';
import { InMemoryAuditThrottle } from './audit-throttle.ts';
import type { PgIdentity } from './compose.ts';
import { Argon2Hasher, cryptoRandom, nodeSha256 } from './crypto.ts';
import { InMemoryConcurrencyGate, InMemoryRateLimiter } from './rate-limiter.ts';

type NewPasswordUser = Pick<User, 'login' | 'passwordHash' | 'role' | 'createdAt'>;

const ssoDefaults = {
  oidcIss: null,
  oidcSub: null,
  email: null,
  groups: [] as string[],
  lastLoginAt: null,
};

const cloneUser = (u: User): User => ({ ...u, groups: [...u.groups] });
const cloneToken = (r: TokenRecord): TokenRecord => ({ ...r });

class MemUserRepository implements UserRepository {
  private readonly rows: User[];

  constructor(initial: User[] = []) {
    this.rows = initial.map(cloneUser);
  }

  async findByLogin(login: string): Promise<User | null> {
    const found = this.rows.find((u) => u.login.toLowerCase() === login.toLowerCase());
    return found ? cloneUser(found) : null;
  }

  async findById(id: string): Promise<User | null> {
    const found = this.rows.find((u) => u.id === id);
    return found ? cloneUser(found) : null;
  }

  async count(): Promise<number> {
    return this.rows.length;
  }

  async insertIfEmpty(u: NewPasswordUser): Promise<User | null> {
    if (this.rows.length > 0) return null;
    const user: User = { ...ssoDefaults, ...u, id: randomUUID(), disabled: false };
    this.rows.push(user);
    return cloneUser(user);
  }

  async list(): Promise<User[]> {
    return this.rows.toSorted((a, b) => a.login.localeCompare(b.login)).map(cloneUser);
  }

  async insert(u: NewPasswordUser): Promise<User | null> {
    if (await this.findByLogin(u.login)) return null;
    const user: User = { ...ssoDefaults, ...u, id: randomUUID(), disabled: false };
    this.rows.push(user);
    return { ...user, groups: [...user.groups] };
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<boolean> {
    const u = this.rows.find((x) => x.id === id);
    if (!u) return false;
    u.passwordHash = passwordHash;
    return true;
  }

  async loginsByIds(ids: string[]): Promise<Map<string, string>> {
    return new Map(this.rows.filter((u) => ids.includes(u.id)).map((u) => [u.id, u.login]));
  }

  async setDisabled(id: string, disabled: boolean): Promise<boolean> {
    const u = this.rows.find((x) => x.id === id);
    if (!u) return false;
    u.disabled = disabled;
    return true;
  }

  async findBySubject(s: OidcSubject): Promise<User | null> {
    const found = this.rows.find((u) => u.oidcIss === s.iss && u.oidcSub === s.sub);
    return found ? { ...found, groups: [...found.groups] } : null;
  }

  async insertSso(input: {
    login: string;
    subject: OidcSubject;
    email: string | null;
    groups: string[];
    role: Role;
    createdAt: Date;
  }): Promise<User | null> {
    if ((await this.findByLogin(input.login)) || (await this.findBySubject(input.subject))) {
      return null;
    }
    const user: User = {
      id: randomUUID(),
      login: input.login,
      passwordHash: null,
      role: input.role,
      disabled: false,
      createdAt: input.createdAt,
      oidcIss: input.subject.iss,
      oidcSub: input.subject.sub,
      email: input.email,
      groups: [...input.groups],
      lastLoginAt: null,
    };
    this.rows.push(user);
    return { ...user, groups: [...user.groups] };
  }

  async recordSsoLogin(
    id: string,
    input: { email: string | null; groups: string[]; role: Role },
  ): Promise<User> {
    const u = this.rows.find((x) => x.id === id);
    if (!u) throw new Error('user not found');
    u.email = input.email;
    u.groups = [...input.groups];
    u.role = input.role;
    return { ...u, groups: [...u.groups] };
  }

  async setLastLogin(id: string, at: Date): Promise<void> {
    const u = this.rows.find((x) => x.id === id);
    if (u) u.lastLoginAt = at;
  }

  async setOidcSubject(id: string, s: OidcSubject | null): Promise<boolean> {
    const u = this.rows.find((x) => x.id === id);
    if (!u) return false;
    u.oidcIss = s?.iss ?? null;
    u.oidcSub = s?.sub ?? null;
    return true;
  }
}

class MemTokenRepository implements TokenRepository {
  private readonly rows: TokenRecord[] = [];

  async insert(t: Omit<TokenRecord, 'id' | 'lastUsedAt' | 'revokedAt'>): Promise<TokenRecord> {
    const row: TokenRecord = { ...t, id: randomUUID(), lastUsedAt: null, revokedAt: null };
    this.rows.push(row);
    return { ...row };
  }

  async findByHash(hash: string): Promise<TokenRecord | null> {
    const row = this.rows.find((r) => r.hash === hash);
    return row ? { ...row } : null;
  }

  async findById(id: string): Promise<TokenRecord | null> {
    const row = this.rows.find((r) => r.id === id);
    return row ? { ...row } : null;
  }

  async listByUser(userId: string): Promise<TokenRecord[]> {
    return this.rows.filter((r) => r.userId === userId).map(cloneToken);
  }

  async revoke(id: string, at: Date): Promise<void> {
    const row = this.rows.find((x) => x.id === id);
    if (row) row.revokedAt = at;
  }

  async revokeAllByUser(userId: string, at: Date): Promise<void> {
    for (const row of this.rows) {
      if (row.userId === userId && !row.revokedAt) row.revokedAt = at;
    }
  }

  async touch(id: string, at: Date): Promise<void> {
    const row = this.rows.find((x) => x.id === id);
    if (row) row.lastUsedAt = at;
  }
}

class MemSessionRepository implements SessionRepository {
  private rows: SessionRecord[] = [];

  async insert(s: SessionRecord): Promise<void> {
    this.rows.push({ ...s });
  }

  async findByHash(idHash: string): Promise<SessionRecord | null> {
    const row = this.rows.find((r) => r.idHash === idHash);
    return row ? { ...row } : null;
  }

  async touch(idHash: string, at: Date): Promise<void> {
    const row = this.rows.find((x) => x.idHash === idHash);
    if (row) row.lastSeenAt = at;
  }

  async delete(idHash: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.idHash !== idHash);
  }

  async deleteByUser(userId: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.userId !== userId);
  }
}

class MemPendingLoginRepository implements PendingLoginRepository {
  private rows: PendingLogin[] = [];

  async insert(p: PendingLogin): Promise<void> {
    this.rows.push({ ...p });
  }

  async consume(state: string): Promise<PendingLogin | null> {
    const found = this.rows.find((r) => r.state === state) ?? null;
    this.rows = this.rows.filter((r) => r.state !== state);
    return found ? { ...found } : null;
  }
}

export function createInMemoryIdentity(localUser?: {
  id: string;
  login: string;
  role: Role;
}): PgIdentity {
  const initialUsers: User[] = localUser
    ? [
        {
          ...ssoDefaults,
          id: localUser.id,
          login: localUser.login,
          passwordHash: null,
          role: localUser.role,
          disabled: false,
          createdAt: new Date(0),
        },
      ]
    : [];
  return {
    users: new MemUserRepository(initialUsers),
    tokens: new MemTokenRepository(),
    sessions: new MemSessionRepository(),
    pendingLogins: new MemPendingLoginRepository(),
    hasher: new Argon2Hasher(),
    sha256: nodeSha256,
    random: cryptoRandom,
    loginLimiter: new InMemoryRateLimiter(5, 15 * 60, 15 * 60),
    ipLimiter: new InMemoryRateLimiter(20, 15 * 60, 15 * 60),
    ipGate: new InMemoryConcurrencyGate(5),
    ssoStartLimiter: new InMemoryRateLimiter(30, 10 * 60, 10 * 60),
    tokenLimiter: new InMemoryRateLimiter(30, 60, 60),
    auditThrottle: new InMemoryAuditThrottle(15 * 60_000),
  };
}
