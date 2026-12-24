/**
 * A stand-in for the Neon SQL client that answers the queries the API routes make, against in-memory tables:
 * siteprocure_entities (with the "newer copy wins" upsert), siteprocure_credentials and siteprocure_push_subscriptions. It recognises each query
 * by its text, so it checks the routes' logic, not the SQL itself.
 */
export interface EntityRow {
  collection: string;
  record_id: string;
  site_id: string | null;
  payload: Record<string, unknown>;
  updated_at: Date;
}

export function fakeNeon({ dailyDigest = false }: { dailyDigest?: boolean } = {}) {
  // The day's stuck-work alert (daily-digest.ts) runs only where a test asks: elsewhere each day counts as sent already
  const dailyRuns = new Set<string>();
  const entities = new Map<string, EntityRow>();
  const credentials = new Map<string, { user_id: string; pin_hash: string; pin_version: number; failed_attempts: number; locked_until: string | null }>();
  const throttle = new Map<string, { window_start: string; failures: number }>();
  const pushSubscriptions = new Map<string, { endpoint: string; user_id: string; role: string; subscription: unknown }>();
  let clock = Date.parse('2026-12-03T09:00:00Z');
  const tick = () => new Date((clock += 1000));

  const put = (collection: string, record: Record<string, unknown>) => {
    entities.set(`${collection}|${record.id}`, {
      collection,
      record_id: String(record.id),
      site_id: (record.site_id as string) ?? null,
      payload: structuredClone(record),
      updated_at: tick(),
    });
  };
  const rows = () => [...entities.values()];
  const payload = (collection: string, id: string) => entities.get(`${collection}|${id}`)?.payload;

  async function run(text: string, values: unknown[]): Promise<unknown[]> {
    const q = text.replace(/\s+/g, ' ');
    if (/^ ?(CREATE|ALTER)/i.test(q)) return [];
    if (q.includes('FROM public.siteprocure_auth_throttle WHERE bucket')) {
      if (/^ ?DELETE/i.test(q)) {
        throttle.delete(String(values[0]));
        return [];
      }
      const row = throttle.get(String(values[0]));
      return row ? [row] : [];
    }
    if (q.includes('INSERT INTO public.siteprocure_auth_throttle')) {
      const [bucket, at] = values as [string, string];
      const windowSeconds = Number(values[3]);
      const row = throttle.get(bucket);
      if (!row || Date.parse(row.window_start) < Date.parse(at) - windowSeconds * 1000) throttle.set(bucket, { window_start: at, failures: 1 });
      else row.failures++;
      return [];
    }

    if (q.includes('public.siteprocure_push_subscriptions')) {
      const subs = [...pushSubscriptions.values()];
      if (q.includes('INSERT INTO')) {
        const [endpoint, user_id, role, json] = values as [string, string, string, string];
        pushSubscriptions.set(endpoint, { endpoint, user_id, role, subscription: JSON.parse(json) });
        return [];
      }
      if (/^ ?DELETE/i.test(q)) {
        const [endpoints, userId] = values as [string | string[], string | undefined];
        for (const s of subs) {
          const match = Array.isArray(endpoints) ? endpoints.includes(s.endpoint) : s.endpoint === endpoints;
          if (match && (userId === undefined || s.user_id === userId)) pushSubscriptions.delete(s.endpoint);
        }
        return [];
      }
      if (q.includes('count(*)')) return [{ total: subs.length }];
      if (q.includes('user_id = ANY(')) return subs.filter((s) => (values[0] as string[]).includes(s.user_id));
      return subs;
    }
    if (q.includes('siteprocure_daily_runs')) {
      const key = String(values[0]);
      if (!dailyDigest || dailyRuns.has(key)) return [];
      dailyRuns.add(key);
      return [{ run_key: key }];
    }
    if (q.includes('FROM public.siteprocure_credentials WHERE user_id')) {
      const c = credentials.get(String(values[0]));
      return c ? [c] : [];
    }
    if (q.includes('INSERT INTO public.siteprocure_credentials')) {
      const [user_id, pin_hash, pin_version, failed_attempts, locked_until] = values as [string, string, number, number, string | null];
      credentials.set(user_id, { user_id, pin_hash, pin_version, failed_attempts, locked_until });
      return [];
    }
    if (q.includes('INSERT INTO public.siteprocure_entities')) {
      // Four parameters (collection, id, site, payload), or three when the site is a literal NULL
      const [collection, recordId, siteId, json] = (values.length === 3 ? [values[0], values[1], null, values[2]] : values) as [string, string, string | null, string];
      const next = JSON.parse(json) as Record<string, unknown>;
      const key = `${collection}|${recordId}`;
      const current = entities.get(key);
      if (current && q.includes('DO NOTHING')) return [];
      const older = String(current?.payload.updated_at ?? '') <= String(next.updated_at ?? '') || !next.updated_at;
      if (!current || older) entities.set(key, { collection, record_id: recordId, site_id: siteId, payload: next, updated_at: tick() });
      return [];
    }
    if (q.includes('record_id = ANY(')) {
      const [collection, ids] = values as [string, string[]];
      return rows().filter((r) => r.collection === collection && ids.includes(r.record_id));
    }
    if (q.includes('AND record_id =')) {
      const [collection, id] = values as [string, string];
      return rows().filter((r) => r.collection === collection && r.record_id === id);
    }
    if (q.includes('SELECT count(*)::int AS total FROM public.siteprocure_entities')) return [{ total: entities.size }];
    if (q.includes('SELECT prefix, max(number)')) {
      const numbered = rows().filter((r) => (values[0] as string[]).includes(r.collection));
      const highest = new Map<string, number>();
      for (const used of numbered.flatMap((r) => [r.record_id, String(r.payload.po_number ?? '')])) {
        const [, prefix, n] = /^([A-Z]+-\d{4}-)(\d+)/.exec(used) ?? [];
        if (prefix) highest.set(prefix, Math.max(highest.get(prefix) ?? 0, Number(n)));
      }
      return [...highest].map(([prefix, n]) => ({ prefix, highest: String(n) }));
    }
    if (q.includes('collection = ANY(')) {
      const [collections] = values as [string[]];
      const matching = rows().filter((r) => collections.includes(r.collection));
      // The sync route's stock check reads whole records, deleted ones left out
      if (q.includes('SELECT collection, payload FROM')) {
        return matching
          .filter((r) => !q.includes("(payload->>'deleted_at') IS NULL") || r.payload.deleted_at == null)
          .map((r) => ({ collection: r.collection, payload: r.payload }));
      }
      return matching
        .map((r) => ({
          collection: r.collection,
          record_id: r.record_id,
          site_id: r.payload.site_id ?? null,
          site_to_id: r.payload.site_to_id ?? null,
          site_from_id: r.payload.site_from_id ?? null,
          po_number: r.payload.po_number ?? null,
        }));
    }
    if (q.includes('AND payload->>')) {
      const [collection, field, value] = values as [string, string, string];
      return rows().filter((r) => r.collection === collection && String(r.payload[field]) === value);
    }
    if (q.includes("collection IN ('siteprocure_sites', 'siteprocure_users', 'siteprocure_settings')")) {
      return rows().filter((r) => ['siteprocure_sites', 'siteprocure_users', 'siteprocure_settings'].includes(r.collection));
    }
    if (q.includes('IS NULL OR collection =')) {
      const [collection, , since] = values as [string | null, string | null, string | null];
      return rows()
        .filter((r) => (!collection || r.collection === collection) && (!since || r.updated_at > new Date(since)))
        .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
    }
    if (q.includes('WHERE collection =')) {
      return rows().filter((r) => r.collection === values[0]);
    }
    throw new Error(`fake-neon: unrecognised query: ${q.slice(0, 120)}`);
  }

  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => run(strings.join('$?'), values),
    { query: (text: string, values: unknown[] = []) => run(text, values) }
  );

  return { sql, entities, credentials, pushSubscriptions, put, payload, dailyRuns };
}
