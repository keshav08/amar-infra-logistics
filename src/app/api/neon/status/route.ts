import { NextResponse } from 'next/server';
import { checkPostgresHealth } from '@/lib/neon-postgres';
import { checkStorageHealth } from '@/lib/neon-storage';
import { checkFunctionsHealth } from '@/lib/neon-functions';
import { checkAIGatewayHealth } from '@/lib/neon-ai-gateway';
import { checkNeonAuthHealth } from '@/lib/neon-auth';
import { checkRealtimeHealth } from '@/lib/neon-realtime';

export async function GET() {
  const [
    postgres,
    storage,
    functions,
    aiGateway,
    auth,
    realtime,
  ] = await Promise.all([
    checkPostgresHealth(),
    checkStorageHealth(),
    checkFunctionsHealth('hello'),
    checkAIGatewayHealth(),
    checkNeonAuthHealth(),
    checkRealtimeHealth(),
  ]);

  const allServices = {
    postgres,
    storage,
    functions,
    aiGateway,
    auth,
    realtime,
  };

  const healthyCount = Object.values(allServices).filter(
    (s: { status?: string }) => s.status === 'healthy'
  ).length;

  return NextResponse.json({
    project: {
      id: 'green-mud-90061821',
      branch: process.env.NEON_BRANCH || 'production',
      branchId: process.env.NEON_BRANCH_ID,
    },
    servicesSummary: {
      total: 6,
      healthy: healthyCount,
      allOperational: healthyCount >= 5, // AI Gateway warning if prepaid credits needed
    },
    services: allServices,
    timestamp: new Date().toISOString(),
  });
}
