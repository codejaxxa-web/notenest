// Local preview server for the PWA build, with an in-memory mock of the
// Cloudflare Worker API. Use it to test the mobile web app end-to-end:
//   node scripts/preview-server.mjs
//   open http://localhost:4173
// This file is a dev tool only; it is never deployed.

import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const buildDir = join(root, 'build');
const port = Number(process.env.PORT || 4173);

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain; charset=utf-8'
};

let nextUserId = 1;
let nextNoteId = 1;
let nextAttachmentId = 1;
const users = new Map(); // email -> { id, email, password }
const tokens = new Map(); // token -> userId
const notes = new Map(); // id -> note
const attachments = new Map(); // id -> attachment

function json(res, status, data) {
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store'
	});
	res.end(JSON.stringify(data));
}

function readBody(req) {
	return new Promise((resolveBody, reject) => {
		let body = '';
		req.on('data', (chunk) => {
			body += chunk;
			if (body.length > 40 * 1024 * 1024) {
				reject(new Error('Body too large'));
				req.destroy();
			}
		});
		req.on('end', () => resolveBody(body));
		req.on('error', reject);
	});
}

function currentUser(req) {
	const auth = req.headers.authorization || '';
	if (!auth.startsWith('Bearer ')) return null;
	const userId = tokens.get(auth.slice(7));
	if (!userId) return null;
	return [...users.values()].find((u) => u.id === userId) ?? null;
}

function publicNote(note) {
	return {
		id: note.id,
		notebook_id: note.notebook_id,
		title: note.title,
		body: note.body,
		pinned: note.pinned,
		archived: note.archived,
		trashed: note.trashed,
		created_at: note.created_at,
		updated_at: note.updated_at
	};
}

function nowIso() {
	return new Date().toISOString();
}

async function handleApi(req, res, url) {
	const path = url.pathname;

	if (path === '/__reset' && req.method === 'POST') {
		users.clear();
		tokens.clear();
		notes.clear();
		attachments.clear();
		nextUserId = 1;
		nextNoteId = 1;
		nextAttachmentId = 1;
		return json(res, 200, { ok: true });
	}

	if (path === '/api/auth/register' && req.method === 'POST') {
		const { email, password } = JSON.parse((await readBody(req)) || '{}');
		const clean = String(email || '').trim().toLowerCase();
		if (!clean.includes('@') || !password || password.length < 6) {
			return json(res, 400, { error: 'Valid email and password (min 6 chars) required' });
		}
		if (users.has(clean)) return json(res, 409, { error: 'Email already registered' });
		const user = { id: nextUserId++, email: clean, password };
		users.set(clean, user);
		const token = `mock-${user.id}-${Math.random().toString(36).slice(2)}`;
		tokens.set(token, user.id);
		return json(res, 201, { token, user: { id: user.id, email: user.email } });
	}

	if (path === '/api/auth/login' && req.method === 'POST') {
		const { email, password } = JSON.parse((await readBody(req)) || '{}');
		const clean = String(email || '').trim().toLowerCase();
		const user = users.get(clean);
		if (!user || user.password !== password) {
			return json(res, 401, { error: 'Invalid email or password' });
		}
		const token = `mock-${user.id}-${Math.random().toString(36).slice(2)}`;
		tokens.set(token, user.id);
		return json(res, 200, { token, user: { id: user.id, email: user.email } });
	}

	const user = currentUser(req);
	if (!user) return json(res, 401, { error: 'Unauthorized' });

	if (path === '/api/auth/me' && req.method === 'GET') {
		return json(res, 200, { id: user.id, email: user.email });
	}

	if (path === '/api/notes' && req.method === 'GET') {
		const list = [...notes.values()]
			.filter((n) => n.user_id === user.id && !n.trashed)
			.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
			.map(publicNote);
		return json(res, 200, list);
	}

	if (path === '/api/notes' && req.method === 'POST') {
		const { notebookId = null, title = '', body = '' } = JSON.parse((await readBody(req)) || '{}');
		const at = nowIso();
		const note = {
			id: nextNoteId++,
			user_id: user.id,
			notebook_id: notebookId ?? null,
			title,
			body,
			pinned: false,
			archived: false,
			trashed: false,
			created_at: at,
			updated_at: at
		};
		notes.set(note.id, note);
		return json(res, 201, publicNote(note));
	}

	const noteMatch = path.match(/^\/api\/notes\/(\d+)$/);
	if (noteMatch) {
		const id = Number(noteMatch[1]);
		const note = notes.get(id);
		if (!note || note.user_id !== user.id) return json(res, 404, { error: 'Not found' });

		if (req.method === 'PUT') {
			const { title = '', body = '', notebookId = null } = JSON.parse((await readBody(req)) || '{}');
			note.title = title;
			note.body = body;
			note.notebook_id = notebookId ?? null;
			note.updated_at = nowIso();
			return json(res, 200, publicNote(note));
		}
		if (req.method === 'DELETE') {
			note.trashed = true;
			note.updated_at = nowIso();
			return json(res, 200, { ok: true });
		}
	}

	if (path === '/api/attachments' && req.method === 'GET') {
		const noteId = Number(url.searchParams.get('noteId'));
		const list = [...attachments.values()]
			.filter((a) => a.user_id === user.id && a.note_id === noteId)
			.sort((a, b) => a.id - b.id)
			.map(({ user_id, ...rest }) => rest);
		return json(res, 200, list);
	}

	if (path === '/api/attachments' && req.method === 'POST') {
		const body = JSON.parse((await readBody(req)) || '{}');
		const attachment = {
			id: nextAttachmentId++,
			user_id: user.id,
			note_id: body.noteId,
			filename: body.filename,
			mime_type: body.mimeType,
			kind: body.kind,
			data_base64: body.dataBase64,
			size_bytes: body.sizeBytes,
			created_at: nowIso()
		};
		attachments.set(attachment.id, attachment);
		const { user_id, ...rest } = attachment;
		return json(res, 201, rest);
	}

	const attMatch = path.match(/^\/api\/attachments\/(\d+)$/);
	if (attMatch && req.method === 'DELETE') {
		const id = Number(attMatch[1]);
		const attachment = attachments.get(id);
		if (attachment && attachment.user_id === user.id) attachments.delete(id);
		return json(res, 200, { ok: true });
	}

	return json(res, 404, { error: 'Not found' });
}

function serveStatic(req, res, url) {
	let pathname = decodeURIComponent(url.pathname);
	if (pathname === '/') pathname = '/index.html';
	const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
	let filePath = join(buildDir, safePath);
	if (!filePath.startsWith(buildDir)) {
		res.writeHead(403);
		res.end('Forbidden');
		return;
	}
	if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
		// SPA fallback
		filePath = join(buildDir, 'index.html');
	}
	const ext = extname(filePath).toLowerCase();

	// Dev-only: ?ios=1 fakes an iPhone user agent before the app boots, so the
	// iOS install hints can be checked on a desktop browser.
	if (ext === '.html' && url.searchParams.get('ios') === '1') {
		const app = url.searchParams.get('inapp');
		let ua =
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
		if (app) ua += ` ${app}/1.0`;
		const html = readFileSync(filePath, 'utf8').replace(
			'</head>',
			`<script>Object.defineProperty(navigator, 'userAgent', { value: ${JSON.stringify(ua)} });</script></head>`
		);
		res.writeHead(200, {
			'Content-Type': MIME['.html'],
			'Cache-Control': 'no-cache'
		});
		res.end(html);
		return;
	}

	res.writeHead(200, {
		'Content-Type': MIME[ext] || 'application/octet-stream',
		'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
	});
	createReadStream(filePath).pipe(res);
}

const server = createServer(async (req, res) => {
	const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
	try {
		if (url.pathname.startsWith('/api/') || url.pathname === '/__reset') {
			await handleApi(req, res, url);
			return;
		}
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			res.writeHead(405);
			res.end('Method not allowed');
			return;
		}
		serveStatic(req, res, url);
	} catch (err) {
		json(res, 500, { error: err?.message || 'Internal error' });
	}
});

server.listen(port, () => {
	console.log(`NoteNest preview running at http://localhost:${port}`);
	console.log('Mock API is in-memory; restarting the server clears accounts and notes.');
});
