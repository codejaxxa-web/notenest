import {
	AuthError,
	ConflictError,
	apiCreateNote,
	apiDeleteNote,
	apiListNotes,
	apiUpdateNote,
	clearCloudSession,
	isCloudActive
} from '../api';
import type { Note } from '../types';

const CACHE_KEY = 'notenest_notes_cache_v1';
const PENDING_KEY = 'notenest_pending_saves_v1';
const RETRY_MS = 5_000;
const POLL_MS = 10_000;

interface PendingSave {
	title: string;
	body: string;
	at: number;
	baseUpdatedAt?: string | null;
}

type PendingMap = Record<string, PendingSave>;

function readJson<T>(key: string, fallback: T): T {
	if (typeof localStorage === 'undefined') return fallback;
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}

function writeJson(key: string, value: unknown) {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// storage can be full or blocked; the app still works online
	}
}

function removeKey(key: string) {
	try {
		localStorage.removeItem(key);
	} catch {
		// ignore
	}
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

class NotesStore {
	notes = $state<Note[]>([]);
	activeNoteId = $state<number | null>(null);
	loading = $state(false);
	saving = $state(false);
	offline = $state(false);
	needsSignIn = $state(false);
	lastError = $state<string | null>(null);
	syncedAt = $state<number | null>(null);
	pendingCount = $state(0);

	private pending: PendingMap = readJson<PendingMap>(PENDING_KEY, {});
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private flushing = false;
	private loadingNow = false;
	private started = false;

	constructor() {
		this.pendingCount = Object.keys(this.pending).length;
	}

	get activeNote(): Note | null {
		return this.notes.find((n) => n.id === this.activeNoteId) ?? null;
	}

	get hasPending(): boolean {
		return this.pendingCount > 0;
	}

	hasPendingFor(id: number): boolean {
		return Boolean(this.pending[id]);
	}

	init() {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;

		this.offline = !navigator.onLine;
		const syncNow = () => {
			if (!navigator.onLine) return;
			if (this.hasPending) {
				void this.flush().then(() => this.load(true));
			} else {
				void this.load(true);
			}
		};

		window.addEventListener('online', () => {
			this.offline = false;
			syncNow();
		});
		window.addEventListener('offline', () => {
			this.offline = true;
		});
		window.addEventListener('focus', syncNow);
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') {
				syncNow();
			}
		});

		this.pollTimer = setInterval(() => {
			if (document.visibilityState === 'visible' && navigator.onLine && !this.flushing) {
				void this.load(true);
			}
		}, POLL_MS);
	}

	private mergePending(list: Note[]): Note[] {
		let dropped = false;
		const merged = list.map((note) => {
			const pending = this.pending[note.id];
			if (!pending) return note;
			// Never let a stale local pending edit overwrite a newer server version
			const serverMs = Date.parse(note.updated_at);
			const baseMs = pending.baseUpdatedAt ? Date.parse(pending.baseUpdatedAt) : NaN;
			const isStale =
				(Number.isFinite(baseMs) && Number.isFinite(serverMs) && serverMs > baseMs) ||
				(!Number.isFinite(baseMs) && Number.isFinite(serverMs) && serverMs > pending.at);
			if (isStale) {
				delete this.pending[note.id];
				dropped = true;
				return note;
			}
			return {
				...note,
				title: pending.title,
				body: pending.body,
				updated_at: new Date(pending.at).toISOString()
			};
		});
		if (dropped) this.persistPending();
		return merged;
	}

	private persistPending() {
		this.pendingCount = Object.keys(this.pending).length;
		writeJson(PENDING_KEY, this.pending);
	}

	async load(silent = false) {
		if (this.loadingNow) return;
		if (!isCloudActive()) {
			this.notes = this.mergePending(readJson<Note[]>(CACHE_KEY, []));
			this.needsSignIn = true;
			this.loading = false;
			return;
		}

		this.loadingNow = true;
		this.needsSignIn = false;
		if (!silent) this.loading = true;
		try {
			const list = await apiListNotes();
			this.notes = this.mergePending(list);
			writeJson(CACHE_KEY, this.notes);
			this.offline = false;
			this.lastError = null;
			this.syncedAt = Date.now();
			if (this.activeNoteId !== null && !this.notes.some((n) => n.id === this.activeNoteId)) {
				this.activeNoteId = null;
			}
			void this.flush();
		} catch (err) {
			if (err instanceof AuthError) {
				this.needsSignIn = true;
			} else if (!silent) {
				this.offline = true;
				this.lastError = errorMessage(err);
			}
			const cached = readJson<Note[]>(CACHE_KEY, []);
			if (cached.length && this.notes.length === 0) this.notes = this.mergePending(cached);
		} finally {
			this.loadingNow = false;
			if (!silent) this.loading = false;
		}
	}

	async create(notebookId: number | null = null): Promise<Note | null> {
		if (!isCloudActive()) {
			this.needsSignIn = true;
			this.lastError = 'Sign in to NoteNest Cloud to create notes.';
			return null;
		}
		try {
			const note = await apiCreateNote('', '', notebookId);
			this.notes = [note, ...this.notes];
			this.activeNoteId = note.id;
			this.offline = false;
			this.lastError = null;
			writeJson(CACHE_KEY, this.notes);
			return note;
		} catch (err) {
			if (err instanceof AuthError) this.needsSignIn = true;
			this.lastError = errorMessage(err);
			return null;
		}
	}

	/** Moves a note into a folder (or out of all folders when `notebookId` is null). */
	async moveToFolder(id: number, notebookId: number | null): Promise<boolean> {
		const found = this.notes.find((n) => n.id === id);
		if (!found) return false;
		const previous = found.notebook_id;

		// Save any pending text first so the move never sends a stale body.
		await this.flush();
		const note = this.notes.find((n) => n.id === id) ?? found;

		this.notes = this.notes.map((n) => (n.id === id ? { ...n, notebook_id: notebookId } : n));
		writeJson(CACHE_KEY, this.notes);

		try {
			const updated = await apiUpdateNote(id, note.title, note.body, notebookId);
			this.notes = this.notes.map((n) => (n.id === id ? updated : n));
			writeJson(CACHE_KEY, this.notes);
			this.offline = false;
			this.lastError = null;
			return true;
		} catch (err) {
			if (err instanceof AuthError) this.needsSignIn = true;
			this.notes = this.notes.map((n) => (n.id === id ? { ...n, notebook_id: previous } : n));
			this.lastError = errorMessage(err);
			return false;
		}
	}

	select(id: number | null) {
		this.activeNoteId = id;
	}

	closeNote() {
		this.activeNoteId = null;
	}

	save(id: number, title: string, body: string) {
		const existing = this.notes.find((n) => n.id === id);
		// Preserve the original server updated_at across rapid keystrokes while a save is pending
		const baseUpdatedAt = this.pending[id]?.baseUpdatedAt ?? existing?.updated_at ?? null;
		const now = new Date().toISOString();
		this.notes = this.notes.map((n) =>
			n.id === id ? { ...n, title, body, updated_at: now } : n
		);
		this.pending[id] = { title, body, at: Date.now(), baseUpdatedAt };
		this.persistPending();

		if (!isCloudActive()) {
			this.needsSignIn = true;
			return;
		}
		void this.flush();
	}

	async flush() {
		if (this.flushing || !isCloudActive()) return;
		const ids = Object.keys(this.pending);
		if (ids.length === 0) return;

		this.flushing = true;
		this.saving = true;
		try {
			for (const key of ids) {
				const entry = this.pending[key];
				if (!entry) continue;
				try {
					const updated = await apiUpdateNote(
						Number(key),
						entry.title,
						entry.body,
						undefined,
						entry.baseUpdatedAt ?? null
					);
					const latest = this.pending[key];
					if (latest === entry) {
						delete this.pending[key];
						this.persistPending();
					} else if (latest) {
						latest.baseUpdatedAt = updated.updated_at;
						this.persistPending();
					}
					this.notes = this.notes.map((n) =>
						n.id === updated.id
							? {
									...updated,
									title: latest?.title ?? updated.title,
									body: latest?.body ?? updated.body
								}
							: n
					);
					writeJson(CACHE_KEY, this.notes);
					this.offline = false;
					this.lastError = null;
					this.syncedAt = Date.now();
				} catch (err) {
					if (err instanceof ConflictError) {
						// Server has a newer version from another device: drop stale local draft & adopt server version
						delete this.pending[key];
						this.persistPending();
						this.notes = this.notes.map((n) =>
							n.id === err.serverNote.id ? err.serverNote : n
						);
						writeJson(CACHE_KEY, this.notes);
						this.lastError = 'Synced newer changes from another device.';
						continue;
					}
					if (err instanceof AuthError) this.needsSignIn = true;
					else this.offline = true;
					this.lastError = errorMessage(err);
					break;
				}
			}
		} finally {
			this.flushing = false;
			this.saving = false;
			if (this.hasPending && !this.needsSignIn) this.scheduleRetry();
		}
	}

	private scheduleRetry() {
		if (this.retryTimer) return;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			void this.flush();
		}, RETRY_MS);
	}

	async remove(id: number) {
		const previous = this.notes;
		this.notes = this.notes.filter((n) => n.id !== id);
		if (this.activeNoteId === id) this.activeNoteId = null;
		if (this.pending[id]) {
			delete this.pending[id];
			this.persistPending();
		}
		writeJson(CACHE_KEY, this.notes);

		try {
			await apiDeleteNote(id);
			this.lastError = null;
		} catch (err) {
			if (err instanceof AuthError) this.needsSignIn = true;
			this.notes = previous;
			this.lastError = errorMessage(err);
			writeJson(CACHE_KEY, previous);
		}
	}

	reset() {
		clearCloudSession();
		this.notes = [];
		this.activeNoteId = null;
		this.pending = {};
		this.persistPending();
		this.needsSignIn = true;
		this.lastError = null;
		this.offline = false;
		this.syncedAt = null;
		removeKey(CACHE_KEY);
	}
}

export const notesStore = new NotesStore();
