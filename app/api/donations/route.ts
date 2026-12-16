import {readDonationSettings, toDonationProgress} from '../../../lib/donations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {'Cache-Control': 'no-store'};

export async function GET() {
  const settings = await readDonationSettings();
  return Response.json(toDonationProgress(settings), {headers});
}
