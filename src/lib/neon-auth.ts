export async function checkNeonAuthHealth() {
  const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
  const jwksUrl = process.env.NEON_AUTH_JWKS_URL;

  if (!authBaseUrl || !jwksUrl) {
    return {
      status: 'error' as const,
      message: 'NEON_AUTH_BASE_URL or NEON_AUTH_JWKS_URL not configured.',
    };
  }

  const start = Date.now();
  try {
    const response = await fetch(jwksUrl, {
      cache: 'no-store',
    });

    const latencyMs = Date.now() - start;
    const jwks = await response.json().catch(() => null);

    return {
      status: response.ok ? ('healthy' as const) : ('degraded' as const),
      statusCode: response.status,
      latencyMs,
      authBaseUrl,
      jwksUrl,
      keysCount: jwks?.keys?.length || 0,
    };
  } catch (error) {
    return {
      status: 'error' as const,
      authBaseUrl,
      jwksUrl,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

