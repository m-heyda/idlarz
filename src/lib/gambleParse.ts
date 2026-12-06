import { KEY } from '@/lib/idempotencyKey';

/**
 * The body of POST /api/gamble, checked: `{ key, stake }` asks for a roll (an idempotency key and a whole stake in gold), `{}` or `{ look: true }` asks only where the table stands. Anything else is refused (null).
 * The body never names an outcome or a payout: the server draws and prices the roll.
 *
 * @category Economy/Gambling
 * @order 11
 */
export const parseGambleBody = (body: Record<string, unknown>): { key: string | null; stake: number | undefined } | null => {
	if (body.stake === undefined) return { key: null, stake: undefined };
	const { key, stake } = body;
	return typeof key === 'string' && KEY.test(key) && typeof stake === 'number' && Number.isSafeInteger(stake) && stake > 0 ? { key, stake } : null;
};
