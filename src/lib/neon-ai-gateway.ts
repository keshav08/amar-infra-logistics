export async function checkAIGatewayHealth() {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;

  if (!baseUrl || !token) {
    return {
      status: 'error' as const,
      message: 'NEON_AI_GATEWAY_BASE_URL or NEON_AI_GATEWAY_TOKEN not configured.',
    };
  }

  const start = Date.now();
  try {
    const response = await fetch(`${baseUrl}/v1/models`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    });

    const latencyMs = Date.now() - start;
    const data = await response.json().catch(() => null);

    return {
      status: response.ok ? ('healthy' as const) : ('degraded' as const),
      statusCode: response.status,
      latencyMs,
      baseUrl,
      modelsCount: data?.data?.length || 0,
      modelsSample: data?.data ? data.data.slice(0, 5).map((m: { id?: string }) => m.id) : [],
    };
  } catch (error) {
    return {
      status: 'error' as const,
      baseUrl,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

