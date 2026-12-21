export interface Note {
	id: number;
	notebook_id: number | null;
	title: string;
	body: string;
	pinned: boolean;
	archived: boolean;
	trashed: boolean;
	created_at: string;
	updated_at: string;
	/** True when the note is shared with the signed-in user by someone else. */
	is_shared?: boolean;
	owner_email?: string | null;
	/** False only when the signed-in user has view-only access to a shared note. */
	can_edit?: boolean;
}

export interface Notebook {
	id: number;
	name: string;
	color: string;
	position: number;
	note_count: number;
	is_shared: boolean;
	owner_email: string | null;
	can_edit?: boolean;
	share_count?: number;
	created_at: string;
	updated_at: string;
}

export type ShareKind = 'note' | 'folder';
export type ShareRole = 'editor' | 'viewer';

export interface Share {
	id: number;
	kind: ShareKind;
	target_id: number;
	email: string;
	role: ShareRole;
	created_at: string;
}

export type AttachmentKind = 'image' | 'pdf' | 'html';

export interface Attachment {
	id: number;
	note_id: number;
	filename: string;
	mime_type: string;
	kind: AttachmentKind;
	data_base64: string;
	size_bytes: number;
	created_at: string;
}
