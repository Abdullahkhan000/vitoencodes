import {timingSafeEqual} from 'node:crypto';
import {runPrismaSync} from '../../../../lib/prisma-sync';

export const runtime = 'nodejs';
export const maxDuration = 60;

function authorized(request: Request) {
  // Vercel Schedules sends CRON_SECRET as a Bearer token.
  // PRISMA_SYNC_SECRET remains a local/manual fallback.
  const expected =
    process.env.CRON_SECRET ||
    process.env.PRISMA_SYNC_SECRET ||
    '';

  const match = request.headers
    .get('authorization')
    ?.match(/^Bearer\s+(.+)$/i);

  const actual = match?.[1] || '';

  if (Buffer.byteLength(expected) < 32) return false;

  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(actual);

  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return Response.json(
      {error: 'Unauthorized'},
      {
        status: 401,
        headers: {'Cache-Control': 'no-store'},
      },
    );
  }

  try {
    const result = await runPrismaSync(20);

    return Response.json(result, {
      status: result.ok ? 200 : 503,
      headers: {'Cache-Control': 'no-store'},
    });
  } catch (error) {
    console.error(
      'Prisma replication worker failed:',
      error instanceof Error ? error.message : 'unknown error',
    );

    return Response.json(
      {
        error: 'Prisma replication failed. Check server logs and the sync outbox.',
      },
      {
        status: 503,
        headers: {'Cache-Control': 'no-store'},
      },
    );
  }
}
