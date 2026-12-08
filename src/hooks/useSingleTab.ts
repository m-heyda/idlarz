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
	/** False once the mount that asked is gone */
	isCurrent: () => boolean;
	/** The lock is ours; it is kept until `release` is called */
	onOwner: (release: () => void) => void;
	onBlocked: () => void;
}

const requestLock = (req: LockRequest): void => {
	navigator.locks
		.request(LOCK_NAME, req.steal ? { steal: true } : { ifAvailable: true }, (lock) => {
			if (!req.isCurrent()) return undefined; // granted to a mount that is gone: let go at once
			if (!lock) {
				if (req.retry) {
					setTimeout(() => {
						if (req.isCurrent()) requestLock({ ...req, retry: false });
					}, TAB_LOCK_RETRY_MS);
					return undefined;
				}
				req.onBlocked();
				return undefined;
			}
			return new Promise<void>((resolve) => req.onOwner(resolve));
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
			isCurrent: () => gen === generation.current,
			onOwner: (resolve) => {
				release.current = resolve;
				// The previous owner saved up to a moment ago: continue from its save, not from this stale tab
				if (steal) void useGameStore.persist.rehydrate();
				setSavePaused(false);
				setStatus('owner');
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
