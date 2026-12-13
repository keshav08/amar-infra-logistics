import { UserProfile, UserRole } from '@/types';

export interface NotificationTarget {
  targetRoles?: UserRole[];
  targetUserIds?: string[];
  targetNames?: string[];
  /** Whoever acted is not told of it (QA 1313). */
  actor_id?: string;
}

function normalizePersonName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(sir|ji)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Returns true if the notification should be delivered to the given user.
 * Enforces that Purchase Head-targeted notifications go ONLY to the respective
 * Purchase Head and never to other Purchase Heads or Admin (director).
 */
export function shouldDeliverNotification(
  target: NotificationTarget,
  user: Pick<UserProfile, 'id' | 'name' | 'role'>
): boolean {
  if (target.actor_id && target.actor_id === user.id) return false;

  if (target.targetRoles && target.targetRoles.length > 0) {
    if (!target.targetRoles.includes(user.role)) {
      return false;
    }
  }

  if (target.targetUserIds && target.targetUserIds.length > 0) {
    if (!target.targetUserIds.includes(user.id)) {
      return false;
    }
  }

  if (target.targetNames && target.targetNames.length > 0) {
    const userNorm = normalizePersonName(user.name);
    const matched = target.targetNames.some((targetName) => {
      const targetNorm = normalizePersonName(targetName);
      return Boolean(targetNorm && (userNorm.includes(targetNorm) || targetNorm.includes(userNorm)));
    });
    if (!matched) {
      return false;
    }
  }

  return true;
}

