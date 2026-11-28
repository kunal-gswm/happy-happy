import crypto from 'node:crypto';
import { eq, or } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { users, userPreferences } from '@happy-happy/db';

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  role: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export class AuthenticationService {
  constructor(private readonly db: Database) {}

  async register(email: string, username: string, password: string): Promise<AuthUser> {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = username.trim();

    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, normalizedEmail), eq(users.username, normalizedUsername)))
      .limit(1);

    if (existing.length > 0) {
      throw new Error('User with that email or username already exists');
    }

    const id = crypto.randomUUID();
    const passwordHash = hashPassword(password);

    await this.db.insert(users).values({
      id,
      email: normalizedEmail,
      username: normalizedUsername,
      passwordHash,
      role: 'user',
    });

    await this.db.insert(userPreferences).values({
      userId: id,
    });

    return { id, email: normalizedEmail, username: normalizedUsername, role: 'user' };
  }

  async login(emailOrUsername: string, password: string): Promise<AuthUser> {
    const identifier = emailOrUsername.trim().toLowerCase();
    const rows = await this.db
      .select()
      .from(users)
      .where(or(eq(users.email, identifier), eq(users.username, emailOrUsername.trim())))
      .limit(1);

    const user = rows[0];
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new Error('Invalid credentials');
    }

    return {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
    };
  }

  async getUserById(id: string): Promise<AuthUser | null> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        role: users.role,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async ensureDefaultLocalUser(): Promise<AuthUser> {
    const existing = await this.db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        role: users.role,
      })
      .from(users)
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }

    return this.register('local@happyhappy.app', 'localuser', crypto.randomBytes(24).toString('hex'));
  }
}
