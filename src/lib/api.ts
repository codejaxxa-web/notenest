import { invoke } from '@tauri-apps/api/core';
import type {
	Attachment,
	AttachmentKind,
	Note,
	Notebook,
	Share,
	ShareKind,
	ShareRole
} from './types';

const TOKEN_KEY = 'notenest_cloud_token';
const EMAIL_KEY = 'notenest_cloud_email';
const URL_KEY = 'notenest_cloud_url';
const GEMINI_KEY_STORAGE = 'notenest_gemini_key';
const DEFAULT_CLOUD_URL = 'https://notenest-cloud.codejaxxa.workers.dev';
const REQUEST_TIMEOUT_MS = 20_000;

export function getLocalGeminiKey(): string {
	if (typeof localStorage === 'undefined') return '';
	try {
		return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
	} catch {
		return '';
	}
}

export function setLocalGeminiKey(key: string) {
	if (typeof localStorage === 'undefined') return;
	try {
		const clean = key.trim();
		if (clean) localStorage.setItem(GEMINI_KEY_STORAGE, clean);
		else localStorage.removeItem(GEMINI_KEY_STORAGE);
	} catch {
		// ignore
	}
}

export function isTauriEnv(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function normalizeUrl(raw: string): string {
	let url = raw.trim().replace(/\/+$/, '');
	if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
	return url;
}

let serverOverrideChecked = false;

/**
 * Lets a local/dev build point at the deployed Worker without editing storage:
 *   http://localhost:4173/?server=https://notenest-cloud.codejaxxa.workers.dev
 */
function consumeServerOverride() {
	if (serverOverrideChecked || typeof window === 'undefined') return;
	serverOverrideChecked = true;
	try {
		const params = new URLSearchParams(window.location.search);
		const server = params.get('server');
		if (!server) return;
		localStorage.setItem(URL_KEY, normalizeUrl(server));
		params.delete('server');
		const qs = params.toString();
		history.replaceState(
			history.state,
			'',
			`${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
		);
	} catch {
		// ignore storage/history errors
	}
}

export function getCloudConfig(): { url: string; token: string | null; email: string | null } {
	if (typeof window === 'undefined') return { url: '', token: null, email: null };
	consumeServerOverride();
	const defaultUrl = isTauriEnv() ? DEFAULT_CLOUD_URL : window.location.origin;
	return {
		url: localStorage.getItem(URL_KEY) || defaultUrl,
		token: localStorage.getItem(TOKEN_KEY),
		email: localStorage.getItem(EMAIL_KEY)
	};
}

export function setCloudUrl(url: string) {
	if (typeof window === 'undefined') return;
	localStorage.setItem(URL_KEY, normalizeUrl(url));
}

export function saveCloudSession(token: string, email: string, url: string) {
	localStorage.setItem(TOKEN_KEY, token);
	localStorage.setItem(EMAIL_KEY, email);
	localStorage.setItem(URL_KEY, normalizeUrl(url));
}

export function clearCloudSession() {
	localStorage.removeItem(TOKEN_KEY);
	localStorage.removeItem(EMAIL_KEY);
}

export function isCloudActive(): boolean {
	const cfg = getCloudConfig();
	return Boolean(cfg.token && cfg.url);
}

export class AuthError extends Error {}

export class ConflictError extends Error {
	serverNote: Note;
	constructor(message: string, serverNote: Note) {
		super(message);
		this.name = 'ConflictError';
		this.serverNote = serverNote;
	}
}

async function cloudFetch<T>(
	path: string,
	init: RequestInit = {},
	timeoutMs = REQUEST_TIMEOUT_MS
): Promise<T> {
	const { url, token } = getCloudConfig();
	if (!url) throw new Error('Cloudflare Worker URL is not set');
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		...(init.headers as Record<string, string> | undefined)
	};
	if (token) {
		headers['Authorization'] = `Bearer ${token}`;
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let res: Response;
	try {
		res = await fetch(`${url}${path}`, {
			cache: 'no-store',
			...init,
			headers,
			signal: controller.signal
		});
	} catch (err) {
		if ((err as Error)?.name === 'AbortError') {
			throw new Error('Request timed out — check your connection and try again.');
		}
		throw new Error('Could not reach NoteNest Cloud — check your connection.');
	} finally {
		clearTimeout(timer);
	}

	const data = await res.json().catch(() => ({}));
	if (res.status === 401) {
		clearCloudSession();
		throw new AuthError('Session expired — please sign in again.');
	}
	if (res.status === 409 && (data as { serverNote?: Note })?.serverNote) {
		throw new ConflictError(
			(data as { error?: string })?.error || 'Note was updated on another device.',
			(data as { serverNote: Note }).serverNote
		);
	}
	if (!res.ok) {
		throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
	}
	return data as T;
}

export async function cloudAuth(
	mode: 'login' | 'register',
	email: string,
	password: string,
	workerUrl: string
): Promise<{ token: string; user: { id: number; email: string } }> {
	const cleanUrl = normalizeUrl(workerUrl);
	setCloudUrl(cleanUrl);

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	let res: Response;
	try {
		res = await fetch(`${cleanUrl}/api/auth/${mode}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ email, password }),
			signal: controller.signal
		});
	} catch (err) {
		if ((err as Error)?.name === 'AbortError') {
			throw new Error('Sign-in timed out — check your connection.');
		}
		throw new Error('Could not reach NoteNest Cloud — check your connection.');
	} finally {
		clearTimeout(timer);
	}

	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error((data as { error?: string })?.error || `Auth failed (${res.status})`);
	}
	saveCloudSession(data.token, data.user.email, cleanUrl);
	return data;
}

function backendRequired(): never {
	if (isTauriEnv()) {
		throw new Error('Local database is unavailable.');
	}
	throw new AuthError('Sign in to NoteNest Cloud to sync your notes.');
}

export async function apiListNotes(): Promise<Note[]> {
	if (isCloudActive()) {
		return cloudFetch<Note[]>('/api/notes');
	}
	if (!isTauriEnv()) backendRequired();
	return invoke<Note[]>('list_notes', { notebookId: null, tagId: null });
}

export async function apiCreateNote(
	title = '',
	body = '',
	notebookId: number | null = null
): Promise<Note> {
	if (isCloudActive()) {
		return cloudFetch<Note>('/api/notes', {
			method: 'POST',
			body: JSON.stringify({ notebookId, title, body })
		});
	}
	if (!isTauriEnv()) backendRequired();
	return invoke<Note>('create_note', { notebookId, title, body });
}

/**
 * Saves title/body, and (when `notebookId` is provided) moves the note into
 * that folder — or out of every folder when it is `null`.
 */
export async function apiUpdateNote(
	id: number,
	title: string,
	body: string,
	notebookId?: number | null,
	baseUpdatedAt?: string | null
): Promise<Note> {
	if (isCloudActive()) {
		const payload: {
			title: string;
			body: string;
			notebookId?: number | null;
			baseUpdatedAt?: string | null;
		} = { title, body };
		if (notebookId !== undefined) payload.notebookId = notebookId;
		if (baseUpdatedAt) payload.baseUpdatedAt = baseUpdatedAt;
		return cloudFetch<Note>(`/api/notes/${id}`, {
			method: 'PUT',
			body: JSON.stringify(payload)
		});
	}
	if (!isTauriEnv()) backendRequired();
	return invoke<Note>('update_note', { id, title, body, notebookId: notebookId ?? null });
}

export async function apiDeleteNote(id: number): Promise<void> {
	if (isCloudActive()) {
		await cloudFetch(`/api/notes/${id}`, { method: 'DELETE' });
		return;
	}
	if (!isTauriEnv()) backendRequired();
	await invoke('delete_note', { id });
}

export async function apiListAttachments(noteId: number): Promise<Attachment[]> {
	if (isCloudActive()) {
		return cloudFetch<Attachment[]>(`/api/attachments?noteId=${noteId}`);
	}
	if (!isTauriEnv()) return [];
	return invoke<Attachment[]>('list_attachments', { noteId });
}

export async function apiAddAttachment(params: {
	noteId: number;
	filename: string;
	mimeType: string;
	kind: AttachmentKind;
	dataBase64: string;
	sizeBytes: number;
}): Promise<Attachment> {
	if (isCloudActive()) {
		return cloudFetch<Attachment>('/api/attachments', {
			method: 'POST',
			body: JSON.stringify(params)
		});
	}
	if (!isTauriEnv()) backendRequired();
	return invoke<Attachment>('add_attachment', params);
}

function base64ToBuffer(b64: string): ArrayBuffer {
	const bin = atob(b64);
	// Allocate the ArrayBuffer directly: a Uint8Array's .buffer is typed
	// ArrayBufferLike, which TypeScript 5.7+ will not accept as a BlobPart.
	const buf = new ArrayBuffer(bin.length);
	const out = new Uint8Array(buf);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return buf;
}

/**
 * Raw bytes for an attachment.
 *
 * Rows written before attachments moved to R2 still carry their bytes inline
 * as base64, and the Tauri build always does, so that path is used when it is
 * there. Otherwise the bytes come from the Worker, which streams them out of
 * R2. The request needs the Bearer token, which an <img src> cannot send, so
 * the caller turns these bytes into an object URL rather than pointing the
 * element at the endpoint directly. A token in the URL would leak into logs
 * and history, so it is never done that way.
 */
export async function apiAttachmentBytes(att: Attachment): Promise<ArrayBuffer> {
	if (att.data_base64) return base64ToBuffer(att.data_base64);

	const { url, token } = getCloudConfig();
	if (!url || !token) throw new Error('Not signed in.');

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	let res: Response;
	try {
		res = await fetch(`${url}/api/attachments/${att.id}/content`, {
			headers: { Authorization: `Bearer ${token}` },
			cache: 'no-store',
			signal: controller.signal
		});
	} catch (err) {
		throw new Error(
			(err as Error)?.name === 'AbortError'
				? 'Timed out loading the attachment.'
				: 'Could not reach NoteNest Cloud.'
		);
	} finally {
		clearTimeout(timer);
	}

	if (res.status === 401) {
		clearCloudSession();
		throw new AuthError('Session expired — please sign in again.');
	}
	if (!res.ok) throw new Error(`Could not load ${att.filename}.`);
	return res.arrayBuffer();
}

/**
 * An object URL for an attachment. Caller must revoke it when done — see
 * revokeAttachmentUrl, which ignores data: URLs safely.
 */
export async function apiAttachmentObjectUrl(att: Attachment): Promise<string> {
	const bytes = await apiAttachmentBytes(att);
	return URL.createObjectURL(new Blob([bytes], { type: att.mime_type }));
}

export function revokeAttachmentUrl(url: string | undefined) {
	if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

/**
 * Moves this user's own attachments off the old inline-base64 path and into
 * R2, a few at a time, in the background.
 *
 * Attachments used to be stored as base64 text inside D1. Rows written that
 * way still work — the Worker reads either path — but they bloat the database
 * and the largest ones sit near D1's row ceiling. Each account can only
 * migrate its own rows, so this runs when that user is signed in rather than
 * through any privileged sweep across everyone's data.
 *
 * Deliberately gentle: it stops at the first failure rather than retrying in a
 * loop, caps the work per session, and pauses between files so a slow phone is
 * not tied up. Whatever is left is picked up next time the app is opened.
 */
export async function runAttachmentBackfill(maxPerSession = 25): Promise<void> {
	if (!isCloudActive()) return;

	let pending: number[];
	try {
		pending = await cloudFetch<number[]>('/api/attachments/pending-migration');
	} catch {
		return;
	}
	if (!Array.isArray(pending) || pending.length === 0) return;

	const { url, token } = getCloudConfig();
	for (const id of pending.slice(0, maxPerSession)) {
		try {
			const res = await fetch(`${url}/api/attachments/${id}/migrate`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${token}` }
			});
			if (!res.ok) return; // stop on the first problem; try again next session
		} catch {
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 400));
	}
}

export async function apiDeleteAttachment(id: number): Promise<void> {
	if (isCloudActive()) {
		await cloudFetch(`/api/attachments/${id}`, { method: 'DELETE' });
		return;
	}
	if (!isTauriEnv()) backendRequired();
	await invoke('delete_attachment', { id });
}

// --- Folders (notebooks) ---

export async function apiListNotebooks(): Promise<Notebook[]> {
	if (isCloudActive()) return cloudFetch<Notebook[]>('/api/notebooks');
	return [];
}

export async function apiCreateNotebook(name: string, color = '#e3a83f'): Promise<Notebook> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<Notebook>('/api/notebooks', {
		method: 'POST',
		body: JSON.stringify({ name, color })
	});
}

export async function apiUpdateNotebook(
	id: number,
	name: string,
	color: string
): Promise<Notebook> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<Notebook>(`/api/notebooks/${id}`, {
		method: 'PUT',
		body: JSON.stringify({ name, color })
	});
}

export async function apiDeleteNotebook(id: number): Promise<void> {
	if (!isCloudActive()) backendRequired();
	await cloudFetch(`/api/notebooks/${id}`, { method: 'DELETE' });
}

// --- Sharing (note or folder, invited by email) ---

export async function apiListShares(
	kind?: ShareKind,
	targetId?: number
): Promise<Share[]> {
	if (!isCloudActive()) return [];
	const qs =
		kind && targetId ? `?kind=${encodeURIComponent(kind)}&targetId=${targetId}` : '';
	return cloudFetch<Share[]>(`/api/shares${qs}`);
}

export async function apiCreateShare(
	kind: ShareKind,
	targetId: number,
	email: string,
	role: ShareRole = 'editor'
): Promise<Share> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<Share>('/api/shares', {
		method: 'POST',
		body: JSON.stringify({ kind, targetId, email, role })
	});
}

export async function apiDeleteShare(id: number): Promise<void> {
	if (!isCloudActive()) backendRequired();
	await cloudFetch(`/api/shares/${id}`, { method: 'DELETE' });
}

// --- NoteBot (Gemini Interactions API + Gemini 4 Live) ---

export interface BotAction {
	tool: string;
	summary: string;
	mutated: boolean;
}

export interface BotChatResponse {
	reply: string;
	actions: BotAction[];
	interactionId: string | null;
	mutated: boolean;
}

export interface BotLiveTokenResponse {
	token: string;
	expireTime: string;
	model: string;
	systemInstruction: string;
	functionDeclarations: Array<{
		name: string;
		description: string;
		parameters: Record<string, unknown>;
	}>;
}

function geminiHeaders(): Record<string, string> {
	const key = getLocalGeminiKey();
	return key ? { 'X-Gemini-Api-Key': key } : {};
}

export async function apiBotStatus(): Promise<{ hasServerKey: boolean }> {
	if (!isCloudActive()) return { hasServerKey: false };
	return cloudFetch<{ hasServerKey: boolean }>('/api/bot/status');
}

export async function apiBotChat(
	message: string,
	previousInteractionId: string | null = null,
	activeNoteId: number | null = null
): Promise<BotChatResponse> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<BotChatResponse>(
		'/api/bot/chat',
		{
			method: 'POST',
			headers: geminiHeaders(),
			body: JSON.stringify({ message, previousInteractionId, activeNoteId })
		},
		60_000
	);
}

export async function apiBotLiveToken(): Promise<BotLiveTokenResponse> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<BotLiveTokenResponse>('/api/bot/live-token', {
		method: 'POST',
		headers: geminiHeaders()
	});
}

export async function apiBotTool(
	name: string,
	args: Record<string, unknown>
): Promise<{ result: unknown; action: BotAction }> {
	if (!isCloudActive()) backendRequired();
	return cloudFetch<{ result: unknown; action: BotAction }>('/api/bot/tool', {
		method: 'POST',
		body: JSON.stringify({ name, args })
	});
}
