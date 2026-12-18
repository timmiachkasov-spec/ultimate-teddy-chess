import { getOnlineService, onlineApiError } from '../../../../lib/online-service';
import { privateJson, readJson, requireSameOrigin } from '../../../../lib/server-validation';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const service = await getOnlineService();
    return privateJson({ room: await service.join(await readJson(request)) });
  } catch (error) { return onlineApiError(error); }
}
