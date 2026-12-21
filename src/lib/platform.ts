// Small platform helpers shared by the install hints. All of them are safe to
// call during SSR (they return false without a browser).

export function isIos(): boolean {
	if (typeof navigator === 'undefined') return false;
	if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
	// iPadOS 13+ reports a desktop "MacIntel" user agent.
	return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

export function isStandalone(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.matchMedia('(display-mode: standalone)').matches) return true;
	return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
