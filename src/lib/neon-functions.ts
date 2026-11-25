export function getNeonFunctionUrl(functionSlug: string = 'hello'): string {
  const branchId = process.env.NEON_BRANCH_ID || 'br-cool-meadow-bdrangpm';
  const suffix = process.env.NEON_FUNCTION_HOST_SUFFIX || '.compute.c-8.us-east-2.aws.neon.tech';
  return `https://${branchId}-${functionSlug}${suffix}`;
}

export async function checkFunctionsHealth(functionSlug: string = 'hello') {
  const url = getNeonFunctionUrl(functionSlug);
  const start = Date.now();

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/json, text/plain, */*',
      },
      cache: 'no-store',
    });

    const latencyMs = Date.now() - start;
    const bodyText = await response.text();

    return {
      status: response.ok ? ('healthy' as const) : ('degraded' as const),
      statusCode: response.status,
      latencyMs,
      functionSlug,
      url,
      responsePreview: bodyText.slice(0, 200),
    };
  } catch (error) {
    return {
      status: 'error' as const,
      functionSlug,
      url,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function invokeNeonFunction(functionSlug: string, method: string = 'GET', data?: unknown) {
  const url = getNeonFunctionUrl(functionSlug);
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    body: data ? JSON.stringify(data) : undefined,
  });

  if (!response.ok) {
    throw new Error(`Neon Function ${functionSlug} returned HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return response.json();
  }
  return response.text();
}

