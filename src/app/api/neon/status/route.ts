import { NextResponse } from 'next/server';
import { checkPostgresHealth } from '@/lib/neon-postgres';
import { checkStorageHealth } from '@/lib/neon-storage';
import { checkFunctionsHealth } from '@/lib/neon-functions';
import { checkAIGatewayHealth } from '@/lib/neon-ai-gateway';
import { checkNeonAuthHealth } from '@/lib/neon-auth';
import { checkRealtimeHealth } from '@/lib/neon-realtime';
import { requireUser } from '@/lib/server/request-auth';

/** Service health for the Director's status panel: up or down and latency only, no endpoints or error text. */
export async function GET(request: Request) {
  const signedIn = await requireUser(request, ['director']);
  if (signedIn instanceof NextResponse) return signedIn;

  const [postgres, storage, functions, aiGateway, auth, realtime] = await Promise.all([
    checkPostgresHealth(),
    checkStorageHealth(),
    checkFunctionsHealth('hello'),
    checkAIGatewayHealth(),
    checkNeonAuthHealth(),
    checkRealtimeHealth(),
  ]);

  const summarize = (s: { status?: string; latencyMs?: number }) => ({ status: s.status, latencyMs: s.latencyMs });
  const services = {
    postgres: summarize(postgres),
    storage: summarize(storage),
    functions: summarize(functions),
    aiGateway: summarize(aiGateway),
    auth: summarize(auth),
    realtime: summarize(realtime),
  };
  const healthyCount = Object.values(services).filter((s) => s.status === 'healthy').length;

  return NextResponse.json({
    servicesSummary: {
      total: 6,
      healthy: healthyCount,
      allOperational: healthyCount >= 5, // AI Gateway warns when prepaid credits are needed
    },
    services,
    timestamp: new Date().toISOString(),
  });
}
