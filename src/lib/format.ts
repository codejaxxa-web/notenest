export function formatTimestamp(iso: string): string {
	const date = new Date(iso);
	const now = new Date();

	const time = date.toLocaleTimeString(undefined, {
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	});

	if (date.toDateString() === now.toDateString()) {
		return `Today, ${time}`;
	}

	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	if (date.toDateString() === yesterday.toDateString()) {
		return `Yesterday, ${time}`;
	}

	return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
