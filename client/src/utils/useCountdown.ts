import { useEffect, useState } from 'react';

// A local countdown from the server's seconds left, restarted with every update.
export const useCountdown = (update: { timeLeft: number } | null) => {
	const [left, setLeft] = useState(0);
	useEffect(() => {
		setLeft(update?.timeLeft ?? 0);
		if (!update?.timeLeft) return;
		const timer = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000);
		return () => clearInterval(timer);
	}, [update]);
	return left;
};
