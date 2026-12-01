import type { SupabaseClient } from '@supabase/supabase-js';
import { offlineCapSec, offlineEfficiency, offlineMinGapSec } from '@/lib/offline/limits';
import { shownIdentity, type ShownIdentity } from '@/catalog/badges';
import { ADMIN_UNLOCK } from '@/catalog/avatars';

/** The landing card's away bar: how long the player has been gone, the cap that counts and the share of income paid. Numbers only, the same ones the claim will use. */
export interface AwayBlock {
	gapSec: number;
	capSec: number;
	efficiency: number;
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * The read-only `away` block of `GET /api/auth/me`: gap = now minus the later of the ledger anchor and the last accepted save (as `claimOffline` measures it), with the cap and efficiency the last
 * save stored (`derived.offlineCapSec` / `offlineEfficiency`, the base limits when an older row lacks them). `null` with no save, an unreadable time, or a gap under `offlineMinGapSec` (nothing to show).
 * It never claims anything and never touches the ledger.
 * Save flags do not change the bar: they only record and the claim never reads them, so the bar shows what the claim will pay (IDL-384).
 *
 * @category Saves & Server/Away time
 * @order 2
 */
export const awayBlockOf = (
	save: { serverSavedAt: number; derived: unknown } | null,
	ledgerAnchorMs: number | null,
	nowMs: number,
	minGapSec: number = offlineMinGapSec(),
): AwayBlock | null => {
	if (!save || !Number.isFinite(save.serverSavedAt)) return null;
	const anchorMs = Math.max(save.serverSavedAt, ledgerAnchorMs !== null && Number.isFinite(ledgerAnchorMs) ? ledgerAnchorMs : 0);
	const gapSec = Math.max(0, (nowMs - anchorMs) / 1000);
	if (gapSec < minGapSec) return null;
	const derived = (typeof save.derived === 'object' && save.derived !== null ? save.derived : {}) as { offlineCapSec?: unknown; offlineEfficiency?: unknown };
	const capSec = num(derived.offlineCapSec) ?? offlineCapSec();
	const efficiency = num(derived.offlineEfficiency) ?? offlineEfficiency();
	return { gapSec: Math.floor(gapSec), capSec, efficiency: Math.min(1, efficiency) };
};

/**
 * Reads the two rows and builds the block; any failed read is simply no block. The save is the player's own row (`supabase`, through RLS). The ledger is the server's record: a player's token may read only `user_id` and `gems` from it
 * (`supabase/schema.sql`), so asking for `anchor_at` with it is refused (42501, a 403 in the log) and the gap silently fell back to the save time. `ledgerDb` is the server's own client for that one read (the route passes the service client);
 * it is always filtered by the signed-in `userId`, and without it the player's client is used as before.
 */
export const loadAway = async (supabase: SupabaseClient, userId: string, nowMs: number, ledgerDb: SupabaseClient = supabase): Promise<AwayBlock | null> => {
	try {
		const [saved, ledger] = await Promise.all([
			supabase.from('player_saves').select('server_saved_at, derived').eq('user_id', userId).maybeSingle(),
			ledgerDb.from('player_ledger').select('anchor_at').eq('user_id', userId).maybeSingle(),
		]);
		if (saved.error || !saved.data) return null;
		const savedAt = Date.parse(String((saved.data as { server_saved_at?: unknown }).server_saved_at));
		const anchor = ledger.error || !ledger.data ? null : Date.parse(String((ledger.data as { anchor_at?: unknown }).anchor_at));
		return awayBlockOf(
			{ serverSavedAt: savedAt, derived: (saved.data as { derived?: unknown }).derived },
			anchor !== null && Number.isFinite(anchor) ? anchor : null,
			nowMs,
		);
	} catch {
		return null;
	}
};

/**
 * The badge, title and nickname colour the landing shows by the name: the same stored choice as the Character window (`profiles.badge_id` / `title_id` / `name_color`, the one place rankings will read too), checked against the
 * achievements the account holds (`player_achievements`, their own rows through RLS) with `shownIdentity`. A failed read is "nothing shown".
 */
export const loadShownIdentity = async (supabase: SupabaseClient, userId: string): Promise<ShownIdentity | null> => {
	try {
		const [earned, choice] = await Promise.all([
			supabase.from('player_achievements').select('achievement_id').eq('user_id', userId),
			supabase.from('profiles').select('badge_id, title_id, name_color, is_admin').eq('id', userId).maybeSingle(),
		]);
		if (earned.error || choice.error) return null;
		const held = (earned.data ?? []).map((row) => String(row.achievement_id));
		// the admin's account also holds the pseudo id of the admin-only badge, title and avatar (same rule as `loadEarnedAchievements`)
		if (choice.data?.is_admin === true) held.push(ADMIN_UNLOCK);
		const shown = shownIdentity(
			{
				badgeId: typeof choice.data?.badge_id === 'string' ? choice.data.badge_id : null,
				titleId: typeof choice.data?.title_id === 'string' ? choice.data.title_id : null,
				nameColor: typeof choice.data?.name_color === 'string' ? choice.data.name_color : null,
			},
			held,
			choice.data?.is_admin === true,
		);
		return shown.badge || shown.title || shown.nameColor || shown.admin ? shown : null;
	} catch {
		return null;
	}
};
