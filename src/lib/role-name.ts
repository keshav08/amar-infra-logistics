import type { UserRole } from '@/types';

/** A role in plain words inside a line of text. The Auditor is stored as `explorer`, its first name (Sunny, 27 Dec). */
export const roleName = (role: UserRole | string): string => (role === 'explorer' ? 'auditor' : role.replace(/_/g, ' '));
