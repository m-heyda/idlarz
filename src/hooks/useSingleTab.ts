import { useCallback, useEffect, useRef, useState } from 'react';
import { useGameStore } from '@/stores/gameStore';
import { setSavePaused } from '@/lib/saveStorage';
import { scoped } from '@/lib/storageScope';

// scoped: a guest game and a signed-in game in two tabs are two different games and must not lock each other out
const LOCK_NAME = scoped('idlarz-game-owner');

/** How long a refused tab waits before it asks once more: a request of this same tab's previous mount may still hold the lock for a moment */
export const TAB_LOCK_RETRY_MS = 300;

export type TabStatus = 'checking' | 'owner' | 'blocked';

interface LockRequest {
	steal: boolean;
	/** Ask once more after {@link TAB_LOCK_RETRY_MS} when the lock is taken */
	retry: boolean;
	/** True once a request of this mount was refused: another tab may have saved since this tab loaded */
	refused: boolean;
	/** False once the mount that asked is gone */
	isCurrent: () => boolean;
	/** The lock is ours; it is kept until `release` is called. `stale` says the save in memory may be older than the stored one */
	onOwner: (release: () => void, stale: boolean) => void;
	onBlocked: () => void;
}

const requestLock = (req: LockRequest): void => {
	navigator.locks
		.request(LOCK_NAME, req.steal ? { steal: true } : { ifAvailable: true }, (lock) => {
			if (!req.isCurrent()) return undefined; // granted to a mount that is gone: let go at once
			if (!lock) {
				if (req.retry) {
					// Another tab may own the game: stop writing (and drop what is pending) while this tab waits to ask again
					setSavePaused(true);
					setTimeout(() => {
						if (req.isCurrent()) requestLock({ ...req, retry: false, refused: true });
					}, TAB_LOCK_RETRY_MS);
					return undefined;
				}
				req.onBlocked();
				return undefined;
			}
			return new Promise<void>((resolve) => req.onOwner(resolve, req.steal || req.refused));
		})
		.catch(() => {
			// Our lock was stolen by another tab
			if (req.isCurrent()) req.onBlocked();
		});
};

/**
 * Only one tab may run the game. Two tabs would each tick and overwrite each other's save.
 * The owning tab holds a Web Lock; another tab sees 'blocked' and can take over (the previous owner is
 * demoted and stops writing). Browsers without Web Locks simply run as owner.
 *
 * A remount of the same tab (React's development double mount, a hot reload, the game view mounting again) must not lock itself out:
 * the cleanup can run before the previous request was granted, so there is nothing to release yet. Each mount is a generation; a request
 * granted to a generation that is gone lets go of the lock at once, and a refused request asks once more after {@link TAB_LOCK_RETRY_MS}
 * before the tab shows itself as blocked. Another tab that really holds the lock is still there on the second ask (IDL-408).
 *
 * Saves are paused from the first refusal on (pending writes dropped), while the status stays 'checking'. A tab that gets the lock
 * only on the retry, or by taking over, may hold an older game than the stored one (the other tab saved and let go in between):
 * it reloads the stored save first and resumes writing only once that is done.
 *
 * @category Architecture/State
 */
export const useSingleTab = () => {
	const [status, setStatus] = useState<TabStatus>('checking');
	const release = useRef<(() => void) | null>(null);
	const generation = useRef(0);

	const acquire = useCallback((steal: boolean) => {
		if (typeof navigator === 'undefined' || !('locks' in navigator)) {
			setStatus('owner');
			return;
		}
		const gen = generation.current;
		requestLock({
			steal,
			retry: !steal,
			refused: false,
			isCurrent: () => gen === generation.current,
			onOwner: (resolve, stale) => {
				release.current = resolve;
				const own = () => {
					if (gen !== generation.current) return; // the mount went away while the save was reloading
					setSavePaused(false);
					setStatus('owner');
				};
				if (!stale) {
					own();
					return;
				}
				// The previous owner saved up to a moment ago: continue from its save, not from this stale tab.
				// Writes stay paused until the stored save is back in memory, or this tab would overwrite it with its old one.
				setSavePaused(true);
				void Promise.resolve(useGameStore.persist.rehydrate()).finally(own);
			},
			onBlocked: () => {
				setSavePaused(true);
				setStatus('blocked');
			},
		});
	}, []);

	useEffect(() => {
		const gens = generation;
		gens.current++;
		acquire(false);
		return () => {
			gens.current++;
			release.current?.();
			release.current = null;
		};
	}, [acquire]);

	return { status, takeOver: () => acquire(true) };
};
