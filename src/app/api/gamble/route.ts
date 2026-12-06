import { onlineRoute } from '@/lib/offlineRoute';
import { gambleRequest } from '@/lib/offline/online';
import { parseGambleBody } from '@/lib/gambleParse';

export const dynamic = 'force-dynamic';

/**
 * The Merchant's Gambling table (IDL-205): `{ key, stake }` rolls once (the server draws the face and records the stake as spent and the payout as granted gold), `{}` only asks where the table stands (the stake cap, the cooldown,
 * the rolls left today). The body names no outcome and no payout.
 */
export async function POST(request: Request) {
	return onlineRoute(
		request,
		(body) => {
			const parsed = parseGambleBody(body);
			if (!parsed) return null;
			const { invVer } = body as { invVer?: unknown };
			return { ...parsed, invVer: Number.isInteger(invVer) && (invVer as number) >= 0 ? (invVer as number) : undefined };
		},
		(deps, userId, body, nowMs) => gambleRequest(deps, userId, body.key, body.stake, nowMs, body.invVer),
	);
}
