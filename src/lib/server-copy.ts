import { changeParts, readParts } from './server-copy-db';

/**
 * The server's records as this device last downloaded them, kept so that opening the app fetches only what changed
 * since (24 Dec: every opening downloaded every record, which used up the database's monthly transfer). It is only
 * ever what the server sent: entries made on the device, and what it shows offline, stay where they were
 * (db-store.ts). One account's copy is never used for another.
 */
type Rec = { id?: unknown };
type Collections = Record<string, Array<{ id: string }>>;

interface Meta {
  v: 1;
  owner: string;
  /** What the account could see when this was downloaded: the server sends everything afresh once it differs. */
  scope: string;
  /** Records in the database at the time: fewer now means some were taken out, which changes alone do not show. */
  rows: number;
  /** The latest change this copy has. */
  upTo: string;
  /** When everything was last downloaded. */
  fullAt: string;
}

export interface ServerCopy extends Meta {
  collections: Collections;
}

export interface Download {
  collections?: Collections;
  latestUpdatedAt?: string;
  full?: boolean;
  scope?: string;
  rows?: number;
}

const META = 'meta';
const PART = 'records:';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Everything is downloaded afresh this often all the same. */
export const MAX_AGE_MS = 7 * DAY_MS;
/** Daily for a Site Engineer: a record that moves to their site does not bring its older history with it. */
export const ENGINEER_MAX_AGE_MS = DAY_MS;
/** A save still under way when the last download was read carries an earlier time than it: look back this far. */
const LOOK_BACK_MS = 5 * 60 * 1000;
/** A device database that does not answer must not keep the app from downloading. */
const READ_LIMIT_MS = 4000;

/** Writes follow one another, so a copy cleared for the next account is not written back by the last one's download. */
let writes: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const run = writes.then(task, task);
  writes = run.catch(() => undefined);
  return run;
}

function readMeta(text: string | undefined): Meta | null {
  try {
    const meta = JSON.parse(text ?? 'null') as Meta | null;
    return meta?.v === 1 && Boolean(meta.owner && meta.scope) && !Number.isNaN(Date.parse(meta.upTo)) ? meta : null;
  } catch {
    return null;
  }
}

/** The records with the changes put in: the changed ones first (newest first, as the server sends them), once each. */
export function withChanges(held: Collections, changes: Collections): Collections {
  const out: Collections = { ...held };
  for (const [collection, changed] of Object.entries(changes)) {
    const ids = new Set(changed.map((r: Rec) => String(r.id)));
    out[collection] = [...changed, ...(held[collection] ?? []).filter((r) => !ids.has(String(r.id)))];
  }
  return out;
}

/** The time to ask for changes from. */
export function resumeFrom(copy: Pick<Meta, 'upTo'>): string {
  return new Date(Date.parse(copy.upTo) - LOOK_BACK_MS).toISOString();
}

/** This account's copy, or null when there is none to use: another account's, too old, or not readable. */
export async function loadServerCopy(owner: string, maxAgeMs = MAX_AGE_MS): Promise<ServerCopy | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<Map<string, string>>((resolve) => {
      timer = setTimeout(() => resolve(new Map()), READ_LIMIT_MS);
    });
    const parts = await Promise.race([inOrder(readParts), limit]);
    const meta = readMeta(parts.get(META));
    if (!meta || meta.owner !== owner) return null;
    const age = Date.now() - Date.parse(meta.fullAt);
    if (!(age >= 0 && age < maxAgeMs)) return null;
    const collections: Collections = {};
    parts.forEach((text, name) => {
      if (name.startsWith(PART)) collections[name.slice(PART.length)] = JSON.parse(text);
    });
    return { ...meta, collections };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Brings the copy up to a download just received: everything, or the changes since `since`. Changes are put in only
 * where they follow on from what is kept (two tabs download in turn), so the copy never claims to have a change it
 * missed. A copy left behind only means a longer list of changes next time.
 */
export function keepServerCopy(owner: string, since: string | null, download: Download): Promise<boolean> {
  const { collections = {}, latestUpdatedAt: upTo, scope, rows } = download;
  if (!upTo || !scope || typeof rows !== 'number' || typeof download.full !== 'boolean') return Promise.resolve(false);
  return inOrder(async () => {
    try {
      if (download.full) {
        const meta: Meta = { v: 1, owner, scope, rows, upTo, fullAt: new Date().toISOString() };
        const next = new Map([[META, JSON.stringify(meta)]]);
        for (const [collection, records] of Object.entries(collections)) next.set(PART + collection, JSON.stringify(records));
        return await changeParts([], () => next, { clear: true });
      }
      const names = Object.keys(collections);
      return await changeParts([META, ...names.map((n) => PART + n)], (held) => {
        const meta = readMeta(held.get(META));
        if (!meta || meta.owner !== owner || meta.scope !== scope || !since) return null;
        if (Date.parse(since) > Date.parse(meta.upTo) || Date.parse(upTo) <= Date.parse(meta.upTo)) return null;
        const next = new Map([[META, JSON.stringify({ ...meta, rows, upTo })]]);
        for (const name of names) {
          const before = JSON.parse(held.get(PART + name) ?? '[]');
          next.set(PART + name, JSON.stringify(withChanges({ [name]: before }, { [name]: collections[name] })[name]));
        }
        return next;
      });
    } catch {
      return false;
    }
  });
}

/** Forgets the copy: another account is signing in on this device. */
export function clearServerCopy(): Promise<boolean> {
  return inOrder(() => changeParts([], () => new Map(), { clear: true }).catch(() => false));
}
