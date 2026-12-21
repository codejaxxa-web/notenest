import {
	apiCreateNotebook,
	apiCreateShare,
	apiDeleteNotebook,
	apiDeleteShare,
	apiListNotebooks,
	apiListShares,
	apiUpdateNotebook,
	isCloudActive
} from '../api';
import type { Notebook, Share, ShareKind, ShareRole } from '../types';

const ACTIVE_KEY = 'notenest_active_folder';

function readActive(): number | null {
	try {
		const raw = localStorage.getItem(ACTIVE_KEY);
		const id = raw ? Number(raw) : NaN;
		return Number.isFinite(id) ? id : null;
	} catch {
		return null;
	}
}

class FoldersStore {
	folders = $state<Notebook[]>([]);
	activeFolderId = $state<number | null>(readActive());
	loading = $state(false);
	error = $state<string | null>(null);

	get activeFolder(): Notebook | null {
		return this.folders.find((f) => f.id === this.activeFolderId) ?? null;
	}

	select(id: number | null) {
		this.activeFolderId = id;
		try {
			if (id === null) localStorage.removeItem(ACTIVE_KEY);
			else localStorage.setItem(ACTIVE_KEY, String(id));
		} catch {
			// ignore storage errors
		}
	}

	async load() {
		if (!isCloudActive()) {
			this.folders = [];
			return;
		}
		this.loading = true;
		try {
			const list = await apiListNotebooks();
			this.folders = list;
			this.error = null;
			if (this.activeFolderId !== null && !list.some((f) => f.id === this.activeFolderId)) {
				this.select(null);
			}
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
		} finally {
			this.loading = false;
		}
	}

	async create(name: string, color = '#e3a83f'): Promise<Notebook | null> {
		const clean = name.trim();
		if (!clean) return null;
		try {
			const folder = await apiCreateNotebook(clean, color);
			this.folders = [...this.folders, folder];
			this.error = null;
			return folder;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return null;
		}
	}

	async rename(id: number, name: string, color: string): Promise<boolean> {
		try {
			const updated = await apiUpdateNotebook(id, name.trim(), color);
			this.folders = this.folders.map((f) =>
				f.id === id ? { ...f, name: updated.name, color: updated.color } : f
			);
			this.error = null;
			return true;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return false;
		}
	}

	async remove(id: number): Promise<boolean> {
		try {
			await apiDeleteNotebook(id);
			this.folders = this.folders.filter((f) => f.id !== id);
			if (this.activeFolderId === id) this.select(null);
			this.error = null;
			return true;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return false;
		}
	}

	async sharesFor(kind: ShareKind, targetId: number): Promise<Share[]> {
		try {
			return await apiListShares(kind, targetId);
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return [];
		}
	}

	async share(
		kind: ShareKind,
		targetId: number,
		email: string,
		role: ShareRole = 'editor'
	): Promise<Share> {
		const share = await apiCreateShare(kind, targetId, email, role);
		if (kind === 'folder') void this.load();
		return share;
	}

	async unshare(id: number): Promise<void> {
		await apiDeleteShare(id);
	}
}

export const foldersStore = new FoldersStore();
