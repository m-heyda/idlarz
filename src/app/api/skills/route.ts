import { KEY, onlineRoute } from '@/lib/offlineRoute';
import { skillsStep } from '@/lib/offline/online';
import { parseSkillsBody, type SkillsRequest } from '@/lib/offline/skillsTypes';

export const dynamic = 'force-dynamic';

type Body = { key: string | null; request: SkillsRequest };

/**
 * Skills v2 (IDL-420): `{ action: 'sync' }` reads (the skillbook rides on every answer), `{ action: 'loadout', key, slots, auto? }` sets the three slots (skill ids or null) and optionally Auto per slot, `{ action: 'unlock', key, id }` unlocks a
 * shared skill with a core of its school. The server judges every one (outside a fight, a skill the account can use, the character level, the core in the crafting bag); `key` is the idempotency key of a write.
 */
export async function POST(request: Request) {
	return onlineRoute(
		request,
		(body): Body | null => {
			const parsed = parseSkillsBody(body);
			if (!parsed) return null;
			if (parsed.action === 'sync') return { key: null, request: parsed };
			return typeof body.key === 'string' && KEY.test(body.key) ? { key: body.key, request: parsed } : null;
		},
		(deps, userId, body, nowMs) => skillsStep(deps, userId, body.key, body.request, nowMs),
	);
}
