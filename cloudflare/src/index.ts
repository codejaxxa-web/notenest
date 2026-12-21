import {
	BOT_SYSTEM_INSTRUCTION,
	INTERACTIONS_TOOLS,
	createLiveEphemeralToken,
	executeBotTool,
	resolveGeminiKey,
	runBotChat
} from './bot';

export interface Env {
	DB: D1Database;
	ASSETS: Fetcher;
	MEDIA: R2Bucket;
	JWT_SECRET?: string;
	GEMINI_API_KEY?: string;
	AI?: any;
}

interface JwtPayload {
	sub: number;
	email: string;
	exp: number;
}

const CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Gemini-Api-Key'
};

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json',
			...CORS_HEADERS
		}
	});
}

function toBase64Url(bytes: Uint8Array): string {
	let str = '';
	for (const b of bytes) str += String.fromCharCode(b);
	return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
	const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
	const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function base64ToBytes(b64: string): Uint8Array {
	if (!b64) return new Uint8Array(0);
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

async function hashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
	const saltBytes = saltHex
		? new Uint8Array(saltHex.match(/.{1,2}/g)!.map((h) => parseInt(h, 16)))
		: crypto.getRandomValues(new Uint8Array(16));
	const salt = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');

	const keyMaterial = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(password),
		'PBKDF2',
		false,
		['deriveBits']
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
		keyMaterial,
		256
	);
	const hash = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
	return { hash, salt };
}

async function signJwt(payload: JwtPayload, secret: string): Promise<string> {
	const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
	const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const data = `${header}.${body}`;
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
	return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyJwt(token: string, secret: string): Promise<JwtPayload | null> {
	const parts = token.split('.');
	if (parts.length !== 3) return null;
	const [header, body, sig] = parts;
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['verify']
	);
	const sigBytes = fromBase64Url(sig);
	const ok = await crypto.subtle.verify(
		'HMAC',
		key,
		sigBytes.buffer as ArrayBuffer,
		new TextEncoder().encode(`${header}.${body}`)
	);
	if (!ok) return null;
	const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as JwtPayload;
	if (payload.exp < Math.floor(Date.now() / 1000)) return null;
	return payload;
}

async function requireUser(req: Request, env: Env): Promise<JwtPayload | null> {
	const auth = req.headers.get('Authorization');
	if (!auth?.startsWith('Bearer ')) return null;
	const secret = env.JWT_SECRET || 'notenest-dev-secret-change-in-prod';
	return verifyJwt(auth.slice(7), secret);
}

function shapeNote(row: any) {
	return {
		...row,
		pinned: Boolean(row.pinned),
		archived: Boolean(row.archived),
		trashed: Boolean(row.trashed),
		is_shared: Boolean(row.is_shared),
		can_edit: row.can_edit === undefined ? true : Boolean(row.can_edit),
		owner_email: row.owner_email ?? null
	};
}

/** Columns returned for a note, plus owner email, shared flag, and edit permission. */
const NOTE_SELECT =
	'n.id, n.notebook_id, n.title, n.body, n.pinned, n.archived, n.trashed, ' +
	'n.created_at, n.updated_at, o.email AS owner_email, ' +
	'CASE WHEN n.user_id = ?1 THEN 0 ELSE 1 END AS is_shared, ' +
	'CASE WHEN n.user_id = ?1 ' +
	'OR EXISTS (SELECT 1 FROM notebooks nb WHERE nb.id = n.notebook_id AND nb.user_id = ?1) ' +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'note' AND s.target_id = n.id AND s.email = ?2 AND s.role = 'editor') " +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = n.notebook_id AND s.email = ?2 AND s.role = 'editor') " +
	'THEN 1 ELSE 0 END AS can_edit';

/**
 * Visibility: the note owner, the folder owner (so notes added by teammates to
 * a shared project are visible to the owner too), anyone with a direct note
 * share, or anyone with a share on the folder the note sits in.
 * Binds ?1 = user id, ?2 = user email.
 */
const NOTE_VISIBLE =
	'(n.user_id = ?1 ' +
	'OR EXISTS (SELECT 1 FROM notebooks nb WHERE nb.id = n.notebook_id AND nb.user_id = ?1) ' +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'note' AND s.target_id = n.id AND s.email = ?2) " +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = n.notebook_id AND s.email = ?2))";

async function loadVisibleNote(env: Env, userId: number, email: string, noteId: number) {
	return env.DB.prepare(
		`SELECT n.user_id, n.notebook_id, ${NOTE_SELECT} FROM notes n ` +
			`JOIN users o ON o.id = n.user_id WHERE n.id = ?3 AND ${NOTE_VISIBLE}`
	)
		.bind(userId, email, noteId)
		.first<any>();
}

function shapeNotebook(row: any) {
	return {
		...row,
		is_shared: Boolean(row.is_shared),
		can_edit: row.can_edit === undefined ? true : Boolean(row.can_edit),
		share_count: Number(row.share_count ?? 0),
		note_count: Number(row.note_count ?? 0)
	};
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS });
		}

		const url = new URL(request.url);
		const path = url.pathname;
		const secret = env.JWT_SECRET || 'notenest-dev-secret-change-in-prod';

		if (!path.startsWith('/api/')) {
			return env.ASSETS.fetch(request);
		}

		try {
			// --- AUTH ---
			if (path === '/api/auth/register' && request.method === 'POST') {
				const { email, password } = (await request.json()) as { email?: string; password?: string };
				const cleanEmail = email?.trim().toLowerCase();
				if (!cleanEmail || !cleanEmail.includes('@') || !password || password.length < 6) {
					return json({ error: 'Valid email and password (min 6 chars) required' }, 400);
				}
				const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?1')
					.bind(cleanEmail)
					.first();
				if (existing) {
					return json({ error: 'Email already registered' }, 409);
				}
				const { hash, salt } = await hashPassword(password);
				const res = await env.DB.prepare(
					'INSERT INTO users (email, password_hash, salt) VALUES (?1, ?2, ?3) RETURNING id, email'
				)
					.bind(cleanEmail, hash, salt)
					.first<{ id: number; email: string }>();

				const token = await signJwt(
					{ sub: res!.id, email: res!.email, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30 },
					secret
				);
				return json({ token, user: res }, 201);
			}

			if (path === '/api/auth/login' && request.method === 'POST') {
				const { email, password } = (await request.json()) as { email?: string; password?: string };
				const cleanEmail = email?.trim().toLowerCase();
				if (!cleanEmail || !password) {
					return json({ error: 'Email and password required' }, 400);
				}
				const row = await env.DB.prepare(
					'SELECT id, email, password_hash, salt FROM users WHERE email = ?1'
				)
					.bind(cleanEmail)
					.first<{ id: number; email: string; password_hash: string; salt: string }>();

				if (!row) return json({ error: 'Invalid email or password' }, 401);
				const { hash } = await hashPassword(password, row.salt);
				if (hash !== row.password_hash) return json({ error: 'Invalid email or password' }, 401);

				const token = await signJwt(
					{ sub: row.id, email: row.email, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30 },
					secret
				);
				return json({ token, user: { id: row.id, email: row.email } });
			}

			const user = await requireUser(request, env);
			if (!user) return json({ error: 'Unauthorized' }, 401);

			if (path === '/api/auth/me' && request.method === 'GET') {
				return json({ id: user.sub, email: user.email });
			}

			// --- NOTEBOT (Gemini Interactions API + Gemini 4 Live ephemeral tokens) ---
			if (path === '/api/bot/status' && request.method === 'GET') {
				return json({ hasServerKey: Boolean(env.GEMINI_API_KEY?.trim()) });
			}

			if (path === '/api/bot/chat' && request.method === 'POST') {
				const apiKey = resolveGeminiKey(request, env);
				if (!apiKey) {
					return json(
						{
							error: 'Gemini API key not configured. Add your free Google AI Studio key in NoteBot Settings (⚙) or set GEMINI_API_KEY on the Worker.',
							code: 'NO_GEMINI_KEY'
						},
						400
					);
				}
				const body = (await request.json()) as {
					message?: string;
					previousInteractionId?: string | null;
					activeNoteId?: number | null;
				};
				const cleanMsg = (body.message ?? '').trim();
				if (!cleanMsg) return json({ error: 'Message is required' }, 400);
				const out = await runBotChat(
					env,
					user,
					apiKey,
					cleanMsg,
					body.previousInteractionId ?? null,
					body.activeNoteId ?? null
				);
				return json(out);
			}

			if (path === '/api/bot/live-token' && request.method === 'POST') {
				const apiKey = resolveGeminiKey(request, env);
				if (!apiKey) {
					return json(
						{
							error: 'Gemini API key not configured. Add your free Google AI Studio key in NoteBot Settings (⚙) or set GEMINI_API_KEY on the Worker.',
							code: 'NO_GEMINI_KEY'
						},
						400
					);
				}
				const { token, expireTime } = await createLiveEphemeralToken(apiKey);
				const functionDeclarations = INTERACTIONS_TOOLS.map((t) => ({
					name: t.name,
					description: t.description,
					parameters: t.parameters
				}));
				return json({
					token,
					expireTime,
					model: 'models/gemini-4-live',
					systemInstruction: BOT_SYSTEM_INSTRUCTION,
					functionDeclarations
				});
			}

			if (path === '/api/bot/tool' && request.method === 'POST') {
				const body = (await request.json()) as {
					name?: string;
					args?: Record<string, any>;
				};
				if (!body.name) return json({ error: 'Tool name required' }, 400);
				const out = await executeBotTool(env, user, body.name, body.args ?? {});
				return json(out);
			}

			// --- FOLDERS (notebooks / projects) ---
			if (path === '/api/notebooks' && request.method === 'GET') {
				const { results } = await env.DB.prepare(
					'SELECT nb.id, nb.name, nb.color, nb.position, nb.created_at, nb.updated_at, ' +
						'o.email AS owner_email, ' +
						'CASE WHEN nb.user_id = ?1 THEN 0 ELSE 1 END AS is_shared, ' +
						'CASE WHEN nb.user_id = ?1 ' +
						"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = nb.id AND s.email = ?2 AND s.role = 'editor') " +
						'THEN 1 ELSE 0 END AS can_edit, ' +
						"(SELECT COUNT(*) FROM shares s WHERE s.kind = 'folder' AND s.target_id = nb.id) AS share_count, " +
						'(SELECT COUNT(*) FROM notes n WHERE n.notebook_id = nb.id AND n.trashed = 0) AS note_count ' +
						'FROM notebooks nb JOIN users o ON o.id = nb.user_id ' +
						'WHERE nb.user_id = ?1 ' +
						"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = nb.id AND s.email = ?2) " +
						'ORDER BY is_shared ASC, nb.position ASC, nb.name COLLATE NOCASE ASC'
				)
					.bind(user.sub, user.email)
					.all<any>();
				return json(results.map(shapeNotebook));
			}

			if (path === '/api/notebooks' && request.method === 'POST') {
				const { name, color } = (await request.json()) as { name?: string; color?: string };
				const cleanName = (name ?? '').trim();
				if (!cleanName) return json({ error: 'Folder name required' }, 400);
				const next = await env.DB.prepare(
					'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM notebooks WHERE user_id = ?1'
				)
					.bind(user.sub)
					.first<any>();
				const row = await env.DB.prepare(
					'INSERT INTO notebooks (user_id, name, color, position) VALUES (?1, ?2, ?3, ?4) ' +
						'RETURNING id, name, color, position, created_at, updated_at'
				)
					.bind(user.sub, cleanName.slice(0, 80), color || '#e3a83f', next?.pos ?? 0)
					.first<any>();
				return json(
					shapeNotebook({ ...row, note_count: 0, is_shared: 0, owner_email: user.email }),
					201
				);
			}

			const notebookMatch = path.match(/^\/api\/notebooks\/(\d+)$/);
			if (notebookMatch) {
				const notebookId = Number(notebookMatch[1]);
				const owned = await env.DB.prepare(
					'SELECT id FROM notebooks WHERE id = ?1 AND user_id = ?2'
				)
					.bind(notebookId, user.sub)
					.first();
				if (!owned) return json({ error: 'Not found' }, 404);

				if (request.method === 'PUT') {
					const { name, color } = (await request.json()) as { name?: string; color?: string };
					const cleanName = (name ?? '').trim();
					if (!cleanName) return json({ error: 'Folder name required' }, 400);
					const row = await env.DB.prepare(
						"UPDATE notebooks SET name = ?1, color = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
							'WHERE id = ?3 AND user_id = ?4 ' +
							'RETURNING id, name, color, position, created_at, updated_at'
					)
						.bind(cleanName.slice(0, 80), color || '#e3a83f', notebookId, user.sub)
						.first<any>();
					return json(shapeNotebook({ ...row, note_count: 0, is_shared: 0 }));
				}

				if (request.method === 'DELETE') {
					// Notes survive: they just fall back to "no folder".
					await env.DB.prepare('UPDATE notes SET notebook_id = NULL WHERE notebook_id = ?1')
						.bind(notebookId)
						.run();
					await env.DB.prepare(
						"DELETE FROM shares WHERE kind = 'folder' AND target_id = ?1 AND owner_id = ?2"
					)
						.bind(notebookId, user.sub)
						.run();
					await env.DB.prepare('DELETE FROM notebooks WHERE id = ?1 AND user_id = ?2')
						.bind(notebookId, user.sub)
						.run();
					return json({ ok: true });
				}
			}

			// --- SHARES (invite by email, for a note or a folder) ---
			if (path === '/api/shares' && request.method === 'GET') {
				const kind = url.searchParams.get('kind');
				const targetId = url.searchParams.get('targetId');
				let query =
					'SELECT id, kind, target_id, email, role, created_at FROM shares WHERE owner_id = ?1';
				const params: unknown[] = [user.sub];
				if ((kind === 'note' || kind === 'folder') && targetId) {
					query += ' AND kind = ?2 AND target_id = ?3';
					params.push(kind, Number(targetId));
				}
				query += ' ORDER BY created_at DESC';
				const { results } = await env.DB.prepare(query).bind(...params).all<any>();
				return json(results);
			}

			if (path === '/api/shares' && request.method === 'POST') {
				const body = (await request.json()) as {
					kind?: string;
					targetId?: number;
					email?: string;
					role?: string;
				};
				const kind = body.kind === 'folder' ? 'folder' : body.kind === 'note' ? 'note' : null;
				if (!kind) return json({ error: 'Share a note or a folder' }, 400);
				const targetId = Number(body.targetId);
				if (!targetId) return json({ error: 'Missing item to share' }, 400);
				const targetEmail = (body.email ?? '').trim().toLowerCase();
				if (!targetEmail.includes('@') || targetEmail.length < 5) {
					return json({ error: 'Enter a valid email address' }, 400);
				}
				if (targetEmail === user.email) {
					return json({ error: 'That is your own account' }, 400);
				}

				const table = kind === 'folder' ? 'notebooks' : 'notes';
				const own = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?1 AND user_id = ?2`)
					.bind(targetId, user.sub)
					.first();
				if (!own) return json({ error: 'Not found' }, 404);

				const role = body.role === 'viewer' ? 'viewer' : 'editor';
				const row = await env.DB.prepare(
					'INSERT INTO shares (owner_id, kind, target_id, email, role) VALUES (?1, ?2, ?3, ?4, ?5) ' +
						'ON CONFLICT(owner_id, kind, target_id, email) DO UPDATE SET role = excluded.role ' +
						'RETURNING id, kind, target_id, email, role, created_at'
				)
					.bind(user.sub, kind, targetId, targetEmail, role)
					.first<any>();
				return json(row, 201);
			}

			const shareMatch = path.match(/^\/api\/shares\/(\d+)$/);
			if (shareMatch && request.method === 'DELETE') {
				const shareId = Number(shareMatch[1]);
				await env.DB.prepare('DELETE FROM shares WHERE id = ?1 AND owner_id = ?2')
					.bind(shareId, user.sub)
					.run();
				return json({ ok: true });
			}

			// --- NOTES ---
			if (path === '/api/notes' && request.method === 'GET') {
				const { results } = await env.DB.prepare(
					`SELECT ${NOTE_SELECT} FROM notes n JOIN users o ON o.id = n.user_id ` +
						`WHERE n.trashed = 0 AND ${NOTE_VISIBLE} ` +
						'ORDER BY n.pinned DESC, n.updated_at DESC'
				)
					.bind(user.sub, user.email)
					.all<any>();
				return json(results.map(shapeNote));
			}

			if (path === '/api/notes' && request.method === 'POST') {
				const {
					notebookId = null,
					title = '',
					body = ''
				} = (await request.json()) as {
					notebookId?: number | null;
					title?: string;
					body?: string;
				};
				if (notebookId != null) {
					const folder = await env.DB.prepare(
						'SELECT nb.id FROM notebooks nb WHERE nb.id = ?1 AND (' +
							'nb.user_id = ?2 ' +
							"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = nb.id AND s.email = ?3 AND s.role = 'editor')" +
							')'
					)
						.bind(notebookId, user.sub, user.email)
						.first();
					if (!folder) return json({ error: 'Project folder not found or view-only' }, 403);
				}
				const row = await env.DB.prepare(
					'INSERT INTO notes (user_id, notebook_id, title, body) VALUES (?1, ?2, ?3, ?4) ' +
						'RETURNING id, notebook_id, title, body, pinned, archived, trashed, created_at, updated_at'
				)
					.bind(user.sub, notebookId ?? null, title, body)
					.first<any>();
				return json(
					shapeNote({ ...row, is_shared: 0, owner_email: user.email }),
					201
				);
			}

			const noteMatch = path.match(/^\/api\/notes\/(\d+)$/);
			if (noteMatch) {
				const noteId = Number(noteMatch[1]);
				const existing = await loadVisibleNote(env, user.sub, user.email, noteId);
				if (!existing) return json({ error: 'Not found' }, 404);

				if (request.method === 'PUT') {
					if (!existing.can_edit) {
						return json({ error: 'You have view-only access to this note' }, 403);
					}
					const { title, body, notebookId, baseUpdatedAt } = (await request.json()) as {
						title: string;
						body: string;
						notebookId?: number | null;
						baseUpdatedAt?: string | null;
					};
					const isOwner = existing.user_id === user.sub;
					const nextTitle = title ?? existing.title;
					const nextBody = body ?? existing.body;

					// Optimistic concurrency check: reject stale writes when the server has a newer version.
					if (
						baseUpdatedAt &&
						existing.updated_at &&
						existing.updated_at !== baseUpdatedAt &&
						(nextTitle !== existing.title || nextBody !== existing.body)
					) {
						return json(
							{
								error: 'Note was updated on another device',
								code: 'CONFLICT',
								serverNote: shapeNote(existing)
							},
							409
						);
					}

					let nextNotebook = existing.notebook_id as number | null;
					if (isOwner && notebookId !== undefined) {
						nextNotebook = notebookId;
						if (nextNotebook != null) {
							const folder = await env.DB.prepare(
								'SELECT id FROM notebooks WHERE id = ?1 AND user_id = ?2'
							)
								.bind(nextNotebook, user.sub)
								.first();
							if (!folder) return json({ error: 'Folder not found' }, 404);
						}
					}

					// Save previous version to note_revisions if content actually changed
					if (nextTitle !== existing.title || nextBody !== existing.body) {
						try {
							await env.DB.prepare(
								'INSERT INTO note_revisions (note_id, editor_id, title, body, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)'
							)
								.bind(noteId, user.sub, existing.title ?? '', existing.body ?? '', existing.updated_at ?? '')
								.run();
						} catch {
							// Don't fail note save if revisions table isn't migrated yet
						}
					}

					const row = await env.DB.prepare(
						"UPDATE notes SET title = ?1, body = ?2, notebook_id = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
							'WHERE id = ?4 ' +
							'RETURNING id, notebook_id, title, body, pinned, archived, trashed, created_at, updated_at'
					)
						.bind(nextTitle, nextBody, nextNotebook, noteId)
						.first<any>();
					return json(
						shapeNote({
							...row,
							is_shared: isOwner ? 0 : 1,
							can_edit: 1,
							owner_email: existing.owner_email
						})
					);
				}

				if (request.method === 'DELETE') {
					if (existing.user_id !== user.sub) {
						return json({ error: 'Only the owner can delete this note' }, 403);
					}
					await env.DB.prepare(
						"UPDATE notes SET trashed = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1"
					)
						.bind(noteId)
						.run();
					return json({ ok: true });
				}
			}

			// --- ATTACHMENTS (bytes in R2, metadata in D1) ---
			// Rows written before the move still hold their bytes as base64 in
			// D1 and have r2_key NULL. Both paths are read here so nothing breaks
			// while the backfill runs.
			if (path === '/api/attachments' && request.method === 'GET') {
				const noteId = Number(url.searchParams.get('noteId'));
				if (!noteId) return json({ error: 'noteId required' }, 400);
				const note = await loadVisibleNote(env, user.sub, user.email, noteId);
				if (!note) return json({ error: 'Not found' }, 404);
				// R2-backed rows return an empty data_base64 on purpose: the client
				// fetches their bytes from /api/attachments/:id/content, so opening
				// a note no longer downloads every attachment in full.
				const { results } = await env.DB.prepare(
					'SELECT id, note_id, filename, mime_type, kind, size_bytes, created_at, ' +
						"CASE WHEN r2_key IS NULL THEN data_base64 ELSE '' END AS data_base64, " +
						'CASE WHEN r2_key IS NULL THEN 0 ELSE 1 END AS in_r2 ' +
						'FROM attachments WHERE note_id = ?1 ORDER BY id ASC'
				)
					.bind(noteId)
					.all<any>();
				return json(results);
			}

			const attContentMatch = path.match(/^\/api\/attachments\/(\d+)\/content$/);
			if (attContentMatch && request.method === 'GET') {
				const attId = Number(attContentMatch[1]);
				const att = await env.DB.prepare(
					'SELECT note_id, filename, mime_type, r2_key, data_base64 FROM attachments WHERE id = ?1'
				)
					.bind(attId)
					.first<any>();
				if (!att) return json({ error: 'Not found' }, 404);
				// Same visibility rule as the note the attachment belongs to.
				const note = await loadVisibleNote(env, user.sub, user.email, att.note_id);
				if (!note) return json({ error: 'Not found' }, 404);

				const headers: Record<string, string> = {
					'Content-Type': att.mime_type || 'application/octet-stream',
					'Content-Disposition': `inline; filename="${String(att.filename || 'file').replace(/"/g, '')}"`,
					// private: an attachment belongs to one account, so it must never
					// sit in a shared cache.
					'Cache-Control': 'private, max-age=31536000, immutable',
					...CORS_HEADERS
				};

				if (att.r2_key) {
					const obj = await env.MEDIA.get(att.r2_key);
					if (!obj) return json({ error: 'Not found' }, 404);
					return new Response(obj.body, { headers });
				}

				return new Response(base64ToBytes(att.data_base64 || ''), { headers });
			}

			// Which of this user's own attachments are still on the old inline
			// path. Scoped to user_id, so it can only ever report their own rows.
			if (path === '/api/attachments/pending-migration' && request.method === 'GET') {
				const { results } = await env.DB.prepare(
					'SELECT id FROM attachments WHERE user_id = ?1 AND r2_key IS NULL ORDER BY id ASC LIMIT 200'
				)
					.bind(user.sub)
					.all<{ id: number }>();
				return json(results.map((r) => r.id));
			}

			// Backfill: move one row's inline base64 into R2. Ownership is checked
			// exactly as everywhere else, so a user can only migrate their own
			// attachments. Idempotent: a row that already has a key is left alone.
			// The copy is read back and size-checked before the key is recorded,
			// and data_base64 is deliberately left in place — clearing it is a
			// separate, explicit step once every row is confirmed readable.
			const attMigrateMatch = path.match(/^\/api\/attachments\/(\d+)\/migrate$/);
			if (attMigrateMatch && request.method === 'POST') {
				const attId = Number(attMigrateMatch[1]);
				const att = await env.DB.prepare(
					'SELECT id, note_id, mime_type, r2_key, data_base64 FROM attachments WHERE id = ?1'
				)
					.bind(attId)
					.first<any>();
				if (!att) return json({ error: 'Not found' }, 404);
				const note = await loadVisibleNote(env, user.sub, user.email, att.note_id);
				if (!note) return json({ error: 'Not found' }, 404);
				if (!note.can_edit) return json({ error: 'View-only access' }, 403);
				if (att.r2_key) return json({ id: attId, migrated: false, reason: 'already in R2' });

				const bytes = base64ToBytes(att.data_base64 || '');
				if (bytes.length === 0) return json({ error: 'Nothing to migrate' }, 400);

				const key = `u${user.sub}/n${att.note_id}/${crypto.randomUUID()}`;
				await env.MEDIA.put(key, bytes, {
					httpMetadata: { contentType: att.mime_type || 'application/octet-stream' }
				});

				const check = await env.MEDIA.get(key);
				const checkSize = check ? (await check.arrayBuffer()).byteLength : -1;
				if (checkSize !== bytes.length) {
					await env.MEDIA.delete(key).catch(() => undefined);
					return json({ error: 'Verification failed', expected: bytes.length, got: checkSize }, 500);
				}

				await env.DB.prepare('UPDATE attachments SET r2_key = ?1, size_bytes = ?2 WHERE id = ?3')
					.bind(key, bytes.length, attId)
					.run();

				return json({ id: attId, migrated: true, bytes: bytes.length, key });
			}

			if (path === '/api/attachments' && request.method === 'POST') {
				const { noteId, filename, mimeType, kind, dataBase64 } = (await request.json()) as {
					noteId: number;
					filename: string;
					mimeType: string;
					kind: string;
					dataBase64: string;
					sizeBytes?: number;
				};
				const note = await loadVisibleNote(env, user.sub, user.email, noteId);
				if (!note) return json({ error: 'Not found' }, 404);
				if (!note.can_edit) return json({ error: 'View-only access' }, 403);

				const bytes = base64ToBytes(dataBase64);
				if (bytes.length === 0) return json({ error: 'Empty file' }, 400);

				// Bytes go to R2; D1 keeps metadata and the key only. size_bytes is
				// taken from the decoded length rather than trusting the client.
				const key = `u${user.sub}/n${noteId}/${crypto.randomUUID()}`;
				await env.MEDIA.put(key, bytes, {
					httpMetadata: { contentType: mimeType || 'application/octet-stream' }
				});

				const row = await env.DB.prepare(
					'INSERT INTO attachments (user_id, note_id, filename, mime_type, kind, data_base64, size_bytes, r2_key) ' +
						"VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, ?7) " +
						"RETURNING id, note_id, filename, mime_type, kind, '' AS data_base64, size_bytes, created_at, 1 AS in_r2"
				)
					.bind(user.sub, noteId, filename, mimeType, kind, bytes.length, key)
					.first<any>();

				if (!row) {
					// Never leave an object with no row pointing at it.
					await env.MEDIA.delete(key).catch(() => undefined);
					return json({ error: 'Could not save attachment' }, 500);
				}
				return json(row, 201);
			}

			const attMatch = path.match(/^\/api\/attachments\/(\d+)$/);
			if (attMatch && request.method === 'DELETE') {
				const attId = Number(attMatch[1]);
				const att = await env.DB.prepare('SELECT note_id, r2_key FROM attachments WHERE id = ?1')
					.bind(attId)
					.first<any>();
				if (!att) return json({ ok: true });
				const note = await loadVisibleNote(env, user.sub, user.email, att.note_id);
				if (!note) return json({ error: 'Not found' }, 404);
				await env.DB.prepare('DELETE FROM attachments WHERE id = ?1').bind(attId).run();
				// Row first, then the object. An orphaned object is harmless; a row
				// pointing at a missing object is not.
				if (att.r2_key) await env.MEDIA.delete(att.r2_key).catch(() => undefined);
				return json({ ok: true });
			}

			return json({ error: 'Not found' }, 404);
		} catch (err: any) {
			return json({ error: err?.message || 'Internal error' }, 500);
		}
	}
};
