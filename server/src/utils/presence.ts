// How long a player whose last connection dropped still counts as in the game. Long enough for a
// network switch, a notification shade or a quick app switch; a player who really left holds the
// round up for this long before it moves on without them.
export const DISCONNECT_GRACE_MS = 15_000;

/**
 * Which sessions have a socket open, and which dropped their last one within the grace period.
 * Rounds use `present()`, so a brief drop doesn't skip a player's turn. Hosting and the rematch
 * roster use the live party room instead, so they react at once.
 */
export const createPresence = ({ graceMs = DISCONNECT_GRACE_MS, onGraceExpired }: {
	graceMs?: number;
	onGraceExpired: (sessionID: string) => void;
}) => {
	const socketSessions = new Map<string, string>(); // socket.id -> sessionID
	const droppedAt = new Map<string, number>(); // sessionID -> drop number, so a stale timer can tell
	let drops = 0;

	const connected = (): Set<string> => new Set(socketSessions.values());

	const startGrace = (sessionID: string): void => {
		const drop = ++drops;
		droppedAt.set(sessionID, drop);
		const timer = setTimeout(() => {
			// Reconnected since, or dropped again (that drop has its own timer).
			if (droppedAt.get(sessionID) !== drop) return;
			droppedAt.delete(sessionID);
			onGraceExpired(sessionID);
		}, graceMs);
		timer.unref?.();
	};

	return {
		connect(socketID: string, sessionID: string): void {
			socketSessions.set(socketID, sessionID);
			droppedAt.delete(sessionID);
		},

		disconnect(socketID: string): void {
			const sessionID = socketSessions.get(socketID);
			socketSessions.delete(socketID);
			// Another tab still has this session connected: nothing was lost.
			if (!sessionID || connected().has(sessionID)) return;
			startGrace(sessionID);
		},

		// After a restart nobody is connected yet: players of restored games count as just
		// dropped, so they get the grace period to reconnect before rounds move on without them.
		awaitReturn(sessionIDs: Iterable<string>): void {
			const live = connected();
			for (const sessionID of sessionIDs) if (!live.has(sessionID)) startGrace(sessionID);
		},

		sessionFor(socketID: string): string | undefined {
			return socketSessions.get(socketID);
		},

		connected,

		// Not connected, but dropped less than graceMs ago.
		dropped: (): Set<string> => new Set(droppedAt.keys()),

		// Connected, or dropped less than graceMs ago.
		present(): Set<string> {
			const sessions = connected();
			droppedAt.forEach((_, sessionID) => sessions.add(sessionID));
			return sessions;
		},
	};
};
