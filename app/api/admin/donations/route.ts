import {authorized, denied} from '../../../../lib/auth';
import {
  readDonationSettings,
  saveDonationSettings,
  toDonationProgress,
} from '../../../../lib/donations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {'Cache-Control': 'no-store'};

export async function GET(request: Request) {
  if (!(await authorized(request))) return denied();
  const settings = await readDonationSettings();
  return Response.json(toDonationProgress(settings), {headers});
}

export async function POST(request: Request) {
  if (!(await authorized(request))) return denied();
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const goalUsd = Number(body.goalUsd);
    const raisedUsd = Number(body.raisedUsd);
    if (!Number.isFinite(goalUsd) || goalUsd <= 0) {
      return Response.json(
        {error: 'Monthly target must be greater than $0.'},
        {status: 400, headers},
      );
    }
    if (!Number.isFinite(raisedUsd) || raisedUsd < 0) {
      return Response.json(
        {error: 'Raised amount must be $0 or more.'},
        {status: 400, headers},
      );
    }
    const updated = await saveDonationSettings({
      goalUsd,
      raisedUsd,
      monthLabel: typeof body.monthLabel === 'string' ? body.monthLabel : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
    });
    return Response.json(updated, {headers});
  } catch (error) {
    return Response.json(
      {error: error instanceof Error ? error.message : 'Could not update donation settings.'},
      {status: 400, headers},
    );
  }
}
