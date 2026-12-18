import { getOnlineService, onlineApiError } from '../../../../lib/online-service';
import { privateJson, readJson, requireSameOrigin } from '../../../../lib/server-validation';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ code: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    const service = await getOnlineService();
    return privateJson({ room: await service.get((await context.params).code) });
  } catch (error) { return onlineApiError(error); }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    requireSameOrigin(request);
    const service = await getOnlineService();
    return privateJson({ room: await service.act((await context.params).code, await readJson(request)) });
  } catch (error) { return onlineApiError(error); }
}
