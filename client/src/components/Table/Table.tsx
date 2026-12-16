import type { ReactNode } from 'react';

type Props = { children: ReactNode };

// The blue table that join, lobby and game screens are played on (DESIGN.md "Colors").
export const Table = ({ children }: Props) => (
	<div className="h-full min-h-screen bg-table text-paper">{children}</div>
);

// The far side of the table: the prompt, and the answers played to it.
export const PlayArea = ({ children }: Props) => (
	<section className="h-[55%] overflow-hidden">{children}</section>
);

// The near side, raised a step: whatever this player can act on.
export const Tray = ({ children }: Props) => (
	<section className="relative z-[1] flex h-[45%] flex-col justify-between border-t-2 border-table-line bg-table-raised px-[15px]">
		{children}
	</section>
);

export const TrayHeading = ({ children }: Props) => (
	<h1 className="my-4 text-center font-display-tight text-[32px] leading-none">{children}</h1>
);

export const TrayNote = ({ children }: Props) => (
	<div className="mb-2 mt-4 text-center text-[15px] font-bold">{children}</div>
);
