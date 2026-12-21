import type { Env } from './index';

export interface BotUser {
	sub: number;
	email: string;
}

export interface BotToolAction {
	tool: string;
	summary: string;
	mutated: boolean;
}

const NOTE_SELECT =
	'n.id, n.notebook_id, n.title, n.body, n.pinned, n.archived, n.trashed, ' +
	'n.created_at, n.updated_at, o.email AS owner_email, ' +
	'CASE WHEN n.user_id = ?1 THEN 0 ELSE 1 END AS is_shared, ' +
	'CASE WHEN n.user_id = ?1 ' +
	'OR EXISTS (SELECT 1 FROM notebooks nb WHERE nb.id = n.notebook_id AND nb.user_id = ?1) ' +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'note' AND s.target_id = n.id AND s.email = ?2 AND s.role = 'editor') " +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = n.notebook_id AND s.email = ?2 AND s.role = 'editor') " +
	'THEN 1 ELSE 0 END AS can_edit';

const NOTE_VISIBLE =
	'(n.user_id = ?1 ' +
	'OR EXISTS (SELECT 1 FROM notebooks nb WHERE nb.id = n.notebook_id AND nb.user_id = ?1) ' +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'note' AND s.target_id = n.id AND s.email = ?2) " +
	"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = n.notebook_id AND s.email = ?2))";

export const BOT_SYSTEM_INSTRUCTION =
	'You are NoteBot, a fast, helpful AI assistant living inside NoteNest (a cloud notes & projects app). ' +
	'For simple greetings or general chat, reply briefly without calling tools. ' +
	'When the user asks about, wants to organize, or wants to edit their notes or folders, use the provided tools first. ' +
	'When updating a note, preserve existing content unless the user explicitly asks to replace or rewrite it. ' +
	'Keep responses short, clear, and friendly. Confirm what you changed.';

/** Tool declarations in Interactions API format (v1). */
export const INTERACTIONS_TOOLS = [
	{
		type: 'function',
		name: 'list_notes',
		description: 'List all notes and folders/projects visible to the user (with IDs, titles, folder names, and short previews).',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description: 'Optional keyword to filter notes by title or text.'
				}
			}
		}
	},
	{
		type: 'function',
		name: 'read_note',
		description: 'Read the full title and content of a specific note by its numeric ID.',
		parameters: {
			type: 'object',
			properties: {
				noteId: { type: 'integer', description: 'Numeric ID of the note to read.' }
			},
			required: ['noteId']
		}
	},
	{
		type: 'function',
		name: 'create_note',
		description: 'Create a new note, optionally inside a project/folder.',
		parameters: {
			type: 'object',
			properties: {
				title: { type: 'string', description: 'Title of the new note.' },
				body: { type: 'string', description: 'Text or simple HTML body of the note.' },
				folderName: {
					type: 'string',
					description: 'Optional folder/project name to place the note in (created if missing).'
				}
			},
			required: ['title']
		}
	},
	{
		type: 'function',
		name: 'update_note',
		description: 'Update an existing note title and/or body (or append text to it).',
		parameters: {
			type: 'object',
			properties: {
				noteId: { type: 'integer', description: 'Numeric ID of the note to update.' },
				title: { type: 'string', description: 'Optional new title.' },
				body: { type: 'string', description: 'New full body text/HTML (when replacing or rewriting).' },
				appendText: {
					type: 'string',
					description: 'Text to append to the end of the existing note instead of replacing it.'
				}
			},
			required: ['noteId']
		}
	},
	{
		type: 'function',
		name: 'create_folder',
		description: 'Create a new project folder to organize notes.',
		parameters: {
			type: 'object',
			properties: {
				name: { type: 'string', description: 'Name of the folder/project.' },
				color: { type: 'string', description: 'Optional hex color like #e3a83f, #34c759, #00c7ff.' }
			},
			required: ['name']
		}
	},
	{
		type: 'function',
		name: 'move_note_to_folder',
		description: 'Move a note into a project folder (creates the folder if it does not exist yet).',
		parameters: {
			type: 'object',
			properties: {
				noteId: { type: 'integer', description: 'Numeric ID of the note to move.' },
				folderName: {
					type: 'string',
					description: 'Destination folder/project name, or empty string to remove from folder.'
				}
			},
			required: ['noteId', 'folderName']
		}
	}
];

function stripHtml(html: string): string {
	return (html || '')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(div|p|li|h[1-6])>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.trim();
}

function toHtmlBody(text: string): string {
	if (!text) return '';
	if (/<(div|p|span|b|strong|i|em|u|ul|ol|li|br|a|h[1-6])\b/i.test(text)) {
		return text;
	}
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/\n/g, '<br>');
}

async function findOrCreateOwnedFolder(env: Env, user: BotUser, folderName: string): Promise<number> {
	const clean = folderName.trim().slice(0, 80);
	const existing = await env.DB.prepare(
		'SELECT id FROM notebooks WHERE user_id = ?1 AND lower(name) = lower(?2)'
	)
		.bind(user.sub, clean)
		.first<{ id: number }>();
	if (existing) return existing.id;

	const next = await env.DB.prepare(
		'SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM notebooks WHERE user_id = ?1'
	)
		.bind(user.sub)
		.first<{ pos: number }>();
	const created = await env.DB.prepare(
		'INSERT INTO notebooks (user_id, name, color, position) VALUES (?1, ?2, ?3, ?4) RETURNING id'
	)
		.bind(user.sub, clean, '#e3a83f', next?.pos ?? 0)
		.first<{ id: number }>();
	return created!.id;
}

export async function executeBotTool(
	env: Env,
	user: BotUser,
	name: string,
	args: Record<string, any>
): Promise<{ result: unknown; action: BotToolAction }> {
	switch (name) {
		case 'list_notes': {
			const q = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : '';
			const [{ results: folders }, { results: notes }] = await Promise.all([
				env.DB.prepare(
					'SELECT id, name, color, CASE WHEN user_id = ?1 THEN 0 ELSE 1 END AS is_shared ' +
						'FROM notebooks WHERE user_id = ?1 ' +
						"OR EXISTS (SELECT 1 FROM shares s WHERE s.kind = 'folder' AND s.target_id = notebooks.id AND s.email = ?2) " +
						'ORDER BY name COLLATE NOCASE ASC'
				)
					.bind(user.sub, user.email)
					.all<any>(),
				env.DB.prepare(
					`SELECT ${NOTE_SELECT} FROM notes n JOIN users o ON o.id = n.user_id ` +
						`WHERE n.trashed = 0 AND ${NOTE_VISIBLE} ORDER BY n.updated_at DESC LIMIT 60`
				)
					.bind(user.sub, user.email)
					.all<any>()
			]);

			const folderMap = new Map<number, string>();
			for (const f of folders) folderMap.set(f.id, f.name);

			const shaped = notes
				.map((n) => {
					const plain = stripHtml(n.body);
					return {
						id: n.id,
						title: n.title || 'Untitled',
						folder: n.notebook_id ? (folderMap.get(n.notebook_id) ?? null) : null,
						updated_at: n.updated_at,
						can_edit: Boolean(n.can_edit),
						is_shared: Boolean(n.is_shared),
						preview: plain.slice(0, 140)
					};
				})
				.filter((n) => {
					if (!q) return true;
					return (
						n.title.toLowerCase().includes(q) ||
						n.preview.toLowerCase().includes(q) ||
						(n.folder ?? '').toLowerCase().includes(q)
					);
				});

			return {
				result: { folders, notes: shaped },
				action: { tool: name, summary: `Checked ${shaped.length} note(s)`, mutated: false }
			};
		}

		case 'read_note': {
			const noteId = Number(args?.noteId);
			if (!noteId) {
				return {
					result: { error: 'noteId is required' },
					action: { tool: name, summary: 'Invalid noteId', mutated: false }
				};
			}
			const note = await env.DB.prepare(
				`SELECT n.user_id, ${NOTE_SELECT} FROM notes n JOIN users o ON o.id = n.user_id ` +
					`WHERE n.id = ?3 AND n.trashed = 0 AND ${NOTE_VISIBLE}`
			)
				.bind(user.sub, user.email, noteId)
				.first<any>();
			if (!note) {
				return {
					result: { error: 'Note not found' },
					action: { tool: name, summary: `Note #${noteId} not found`, mutated: false }
				};
			}
			return {
				result: {
					id: note.id,
					title: note.title,
					text: stripHtml(note.body).slice(0, 12000),
					updated_at: note.updated_at,
					can_edit: Boolean(note.can_edit)
				},
				action: { tool: name, summary: `Read "${note.title || 'Untitled'}"`, mutated: false }
			};
		}

		case 'create_folder': {
			const folderName = String(args?.name ?? '').trim().slice(0, 80);
			if (!folderName) {
				return {
					result: { error: 'Folder name required' },
					action: { tool: name, summary: 'Missing folder name', mutated: false }
				};
			}
			const id = await findOrCreateOwnedFolder(env, user, folderName);
			return {
				result: { ok: true, id, name: folderName },
				action: { tool: name, summary: `Created folder "${folderName}"`, mutated: true }
			};
		}

		case 'create_note': {
			const title = String(args?.title ?? 'Untitled').trim();
			const body = toHtmlBody(String(args?.body ?? ''));
			let notebookId: number | null = null;
			const folderName = typeof args?.folderName === 'string' ? args.folderName.trim() : '';
			if (folderName) {
				notebookId = await findOrCreateOwnedFolder(env, user, folderName);
			}
			const row = await env.DB.prepare(
				'INSERT INTO notes (user_id, notebook_id, title, body) VALUES (?1, ?2, ?3, ?4) ' +
					'RETURNING id, title, notebook_id, updated_at'
			)
				.bind(user.sub, notebookId, title, body)
				.first<any>();
			return {
				result: { ok: true, note: row },
				action: {
					tool: name,
					summary: `Created "${title}"${folderName ? ` in ${folderName}` : ''}`,
					mutated: true
				}
			};
		}

		case 'update_note': {
			const noteId = Number(args?.noteId);
			if (!noteId) {
				return {
					result: { error: 'noteId is required' },
					action: { tool: name, summary: 'Missing noteId', mutated: false }
				};
			}
			const existing = await env.DB.prepare(
				`SELECT n.user_id, ${NOTE_SELECT} FROM notes n JOIN users o ON o.id = n.user_id ` +
					`WHERE n.id = ?3 AND n.trashed = 0 AND ${NOTE_VISIBLE}`
			)
				.bind(user.sub, user.email, noteId)
				.first<any>();
			if (!existing) {
				return {
					result: { error: 'Note not found' },
					action: { tool: name, summary: `Note #${noteId} not found`, mutated: false }
				};
			}
			if (!existing.can_edit) {
				return {
					result: { error: 'View-only access on this note' },
					action: { tool: name, summary: 'Cannot edit view-only note', mutated: false }
				};
			}

			const nextTitle = typeof args?.title === 'string' && args.title.trim() ? args.title.trim() : existing.title;
			let nextBody = existing.body ?? '';
			if (typeof args?.appendText === 'string' && args.appendText.trim()) {
				const added = toHtmlBody(args.appendText.trim());
				nextBody = nextBody ? `${nextBody}<br><br>${added}` : added;
			} else if (typeof args?.body === 'string') {
				nextBody = toHtmlBody(args.body);
			}

			// Snapshot previous version to note_revisions first
			try {
				await env.DB.prepare(
					'INSERT INTO note_revisions (note_id, editor_id, title, body, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)'
				)
					.bind(noteId, user.sub, existing.title ?? '', existing.body ?? '', existing.updated_at ?? '')
					.run();
			} catch {
				// ignore if table not present
			}

			const updated = await env.DB.prepare(
				"UPDATE notes SET title = ?1, body = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
					'WHERE id = ?3 RETURNING id, title, updated_at'
			)
				.bind(nextTitle, nextBody, noteId)
				.first<any>();

			return {
				result: { ok: true, note: updated },
				action: { tool: name, summary: `Updated "${nextTitle || 'Untitled'}"`, mutated: true }
			};
		}

		case 'move_note_to_folder': {
			const noteId = Number(args?.noteId);
			const folderName = String(args?.folderName ?? '').trim();
			const existing = await env.DB.prepare(
				'SELECT id, title FROM notes WHERE id = ?1 AND user_id = ?2 AND trashed = 0'
			)
				.bind(noteId, user.sub)
				.first<{ id: number; title: string }>();
			if (!existing) {
				return {
					result: { error: 'Note not found or you are not the owner' },
					action: { tool: name, summary: 'Cannot move note', mutated: false }
				};
			}
			const notebookId = folderName ? await findOrCreateOwnedFolder(env, user, folderName) : null;
			await env.DB.prepare(
				"UPDATE notes SET notebook_id = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2"
			)
				.bind(notebookId, noteId)
				.run();
			return {
				result: { ok: true, noteId, notebookId, folderName: folderName || null },
				action: {
					tool: name,
					summary: folderName
						? `Moved "${existing.title || 'Untitled'}" → ${folderName}`
						: `Removed "${existing.title || 'Untitled'}" from folder`,
					mutated: true
				}
			};
		}

		default:
			return {
				result: { error: `Unknown tool: ${name}` },
				action: { tool: name, summary: `Unknown tool ${name}`, mutated: false }
			};
	}
}

export function resolveGeminiKey(request: Request, env: Env): string | null {
	const headerKey = request.headers.get('X-Gemini-Api-Key')?.trim();
	if (headerKey) return headerKey;
	const envKey = env.GEMINI_API_KEY?.trim();
	return envKey || null;
}

/**
 * Text/command turn via Gemini Interactions API (v1, gemini-4-hydrogen) with
 * automatic tool execution against the user's NoteNest D1 database.
 */
export async function runBotChat(
	env: Env,
	user: BotUser,
	apiKey: string,
	message: string,
	previousInteractionId?: string | null,
	activeNoteId?: number | null
): Promise<{ reply: string; actions: BotToolAction[]; interactionId: string | null; mutated: boolean }> {
	const actions: BotToolAction[] = [];
	let mutated = false;
	const sys = activeNoteId
		? `${BOT_SYSTEM_INSTRUCTION} The user currently has note ID ${activeNoteId} open in the editor.`
		: BOT_SYSTEM_INSTRUCTION;

	let payload: Record<string, unknown> = {
		model: 'gemini-3.5-flash-lite',
		input: message,
		system_instruction: sys,
		generation_config: { thinking_level: 'minimal' },
		tools: INTERACTIONS_TOOLS
	};
	if (previousInteractionId) {
		payload.previous_interaction_id = previousInteractionId;
	}

	let interactionId: string | null = previousInteractionId ?? null;

	for (let hop = 0; hop < 6; hop++) {
		const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-goog-api-key': apiKey
			},
			body: JSON.stringify(payload)
		});

		const data = (await res.json().catch(() => ({}))) as any;
		if (!res.ok) {
			const msg = data?.error?.message || `Gemini API error (${res.status})`;
			throw new Error(msg);
		}

		interactionId = data.id ?? interactionId;
		const steps: any[] = Array.isArray(data.steps) ? data.steps : [];
		const calls = steps.filter((s) => s.type === 'function_call');

		if (calls.length === 0) {
			const texts = steps
				.filter((s) => s.type === 'model_output' || s.type === 'text')
				.flatMap((s) => {
					if (typeof s.text === 'string') return [s.text];
					if (Array.isArray(s.content)) {
						return s.content
							.filter((c: any) => c.type === 'text' && typeof c.text === 'string')
							.map((c: any) => c.text);
					}
					return [];
				});
			const reply = texts.join('\n').trim() || (actions.length > 0 ? 'Done!' : 'No response.');
			return { reply, actions, interactionId, mutated };
		}

		const results: any[] = [];
		for (const call of calls) {
			const args =
				typeof call.arguments === 'string'
					? (() => {
							try {
								return JSON.parse(call.arguments);
							} catch {
								return {};
							}
						})()
					: (call.arguments ?? {});
			const { result, action } = await executeBotTool(env, user, call.name, args);
			actions.push(action);
			if (action.mutated) mutated = true;
			results.push({
				type: 'function_result',
				call_id: call.id,
				name: call.name,
				result: JSON.stringify(result)
			});
		}

		payload = {
			model: 'gemini-3.5-flash-lite',
			previous_interaction_id: interactionId,
			system_instruction: sys,
			generation_config: { thinking_level: 'minimal' },
			tools: INTERACTIONS_TOOLS,
			input: results
		};
	}

	return {
		reply: 'Finished running your requested actions.',
		actions,
		interactionId,
		mutated
	};
}

/**
 * Mints a short-lived ephemeral token for Gemini 4 Live WebSocket sessions so
 * the permanent GEMINI_API_KEY never leaves Cloudflare Workers.
 */
export async function createLiveEphemeralToken(apiKey: string): Promise<{ token: string; expireTime: string }> {
	const expireTime = new Date(Date.now() + 25 * 60 * 1000).toISOString();
	const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

	const res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-goog-api-key': apiKey
		},
		body: JSON.stringify({
			uses: 1,
			expireTime,
			newSessionExpireTime
		})
	});

	const data = (await res.json().catch(() => ({}))) as any;
	if (!res.ok || !data?.name) {
		throw new Error(data?.error?.message || `Could not create Live API token (${res.status})`);
	}
	return { token: data.name as string, expireTime };
}
