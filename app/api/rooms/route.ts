import { getOnlineService, onlineApiError } from '../../../lib/online-service';
import { privateJson, readJson, requireSameOrigin } from '../../../lib/server-validation';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const service = await getOnlineService();
    return privateJson({ rooms: await service.list() });
  } catch (error) { return onlineApiError(error); }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const service = await getOnlineService();
    return privateJson({ room: await service.create(await readJson(request)) }, 201);
  } catch (error) { return onlineApiError(error); }
}
