import { NextResponse } from 'next/server';
import { checkFunctionsHealth, invokeNeonFunction } from '@/lib/neon-functions';

export async function GET() {
  const health = await checkFunctionsHealth('hello');
  return NextResponse.json(health);
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const result = await invokeNeonFunction('hello', 'POST', body);
    return NextResponse.json({
      success: true,
      function: 'hello',
      output: result,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
