import crypto from 'node:crypto';

export function signRealtimeQuery(querySql: string, secret?: string) {
  const secretKey = secret || process.env.NEON_REALTIME_SECRET;
  if (!secretKey) {
    throw new Error('NEON_REALTIME_SECRET is not configured.');
  }

  const hmac = crypto.createHmac('sha256', secretKey);
  hmac.update(querySql);
  const signature = hmac.digest('hex');

  return {
    query: querySql,
    signature,
    timestamp: Date.now(),
  };
}

export async function checkRealtimeHealth() {
  const realtimeUrl = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;

  if (!realtimeUrl || !secret) {
    return {
      status: 'error' as const,
      message: 'NEON_REALTIME_URL or NEON_REALTIME_SECRET not configured.',
    };
  }

  try {
    // Generate sample sealed query token
    const sampleToken = signRealtimeQuery(
      'SELECT id, status, item_category, site_name FROM site_requirements ORDER BY created_at DESC LIMIT 10'
    );

    return {
      status: 'healthy' as const,
      realtimeUrl,
      hasSecret: Boolean(secret),
      secretPrefix: secret.substring(0, 8) + '...',
      testTokenGenerated: Boolean(sampleToken.signature),
    };
  } catch (error) {
    return {
      status: 'error' as const,
      realtimeUrl,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

