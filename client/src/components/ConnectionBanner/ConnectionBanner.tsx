import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { onConnectionChange } from '@/api';

// Shown while the game socket is reconnecting, so a stalled screen explains itself (DESIGN.md
// "Empty, loading and error states"). A panel, so tint and border rather than a shadow (DESIGN.md
// "Elevation & Depth"). Nothing shows before the first connection.
const ConnectionBanner = () => {
	const [connected, setConnected] = useState(true);
	const tv = useLocation().pathname.startsWith('/tv/'); // a shared screen has no hand

	useEffect(() => onConnectionChange(setConnected), []);

	if (connected) return null;
	return (
		<div role="status" className="fixed top-3 inset-x-4 z-50 mx-auto max-w-md flex items-center gap-3 bg-table-raised border border-table-line text-paper px-4 py-3 rounded-lg">
			<span className="bg-riso-yellow text-ink rounded-sm px-2 py-0.5 font-mono text-xs font-bold shrink-0">HEADS UP</span>
			<span className="font-bold">{tv ? 'Reconnecting to the game.' : 'Reconnecting. Your hand is safe.'}</span>
		</div>
	);
};

export default ConnectionBanner;
