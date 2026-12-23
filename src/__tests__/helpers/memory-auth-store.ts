import type { AuthStore, Credential } from '@/lib/server/auth-store';
import { lastTenDigits } from '@/lib/server/auth-store';
import type { NotificationRecord, UserProfile } from '@/types';

/** The sign-in tables in memory, with the same rules as the Postgres version. */
export function memoryAuthStore(users: UserProfile[] = []) {
  const userMap = new Map(users.map((u) => [u.id, { ...u }]));
  const credentials = new Map<string, Credential>();
  const throttle = new Map<string, { start: number; failures: number }>();
  const notifications: NotificationRecord[] = [];
  const settings: { sign_up_open?: boolean } = {};

  const store: AuthStore = {
    async usersByPhone(digits) {
      return [...userMap.values()].filter((u) => lastTenDigits(u.phone) === digits).map((u) => ({ ...u }));
    },
    async user(id) {
      const u = userMap.get(id);
      return u ? { ...u } : null;
    },
    async saveUser(user) {
      userMap.set(user.id, { ...user });
    },
    async credential(userId) {
      const c = credentials.get(userId);
      return c ? { ...c } : null;
    },
    async saveCredential(c) {
      credentials.set(c.userId, { ...c });
    },
    async failures(bucket, windowSeconds, now) {
      const t = throttle.get(bucket);
      if (!t || (now.getTime() - t.start) / 1000 > windowSeconds) return 0;
      return t.failures;
    },
    async recordFailure(bucket, windowSeconds, now) {
      const t = throttle.get(bucket);
      if (!t || (now.getTime() - t.start) / 1000 > windowSeconds) throttle.set(bucket, { start: now.getTime(), failures: 1 });
      else t.failures++;
    },
    async clearFailures(bucket) {
      throttle.delete(bucket);
    },
    async addNotifications(records) {
      notifications.push(...records);
    },
    async settings() {
      return settings;
    },
  };
  return { store, userMap, credentials, notifications, settings };
}
