<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { listen, type UnlistenFn } from '@tauri-apps/api/event';
	import {
		apiAddAttachment,
		apiAttachmentObjectUrl,
		apiDeleteAttachment,
		apiListAttachments,
		revokeAttachmentUrl
	} from '../api';
	import { notesStore } from '../stores/notes.svelte';
	import { foldersStore } from '../stores/folders.svelte';
	import { formatTimestamp } from '../format';
	import type { Attachment, AttachmentKind } from '../types';
	import EditorToolbar from './EditorToolbar.svelte';
	import MobileStyleRail from './MobileStyleRail.svelte';
	import AttachmentPreviewModal from './AttachmentPreviewModal.svelte';
	import ShareSheet from './ShareSheet.svelte';

	let { onback }: { onback?: () => void } = $props();

	const SECTION_BORDERS = ['#e3a83f', '#34c759', '#00c7ff', '#ff2d55', '#b48ee0', '#ffffff'];
	const SECTION_BGS = [
		{ label: 'None', value: 'transparent' },
		{ label: 'Dark Slate', value: 'rgba(30, 36, 48, 0.88)' },
		{ label: 'Warm Gold', value: 'rgba(66, 46, 16, 0.72)' },
		{ label: 'Emerald', value: 'rgba(14, 52, 42, 0.75)' },
		{ label: 'Ocean', value: 'rgba(14, 42, 68, 0.78)' },
		{ label: 'Crimson', value: 'rgba(68, 18, 28, 0.78)' },
		{ label: 'Violet', value: 'rgba(46, 24, 68, 0.78)' }
	];

	let title = $state('');
	let editorEl: HTMLDivElement | undefined = $state();
	let fileInputEl: HTMLInputElement | undefined = $state();
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let loadedNoteId = $state<number | null>(null);
	let loadedUpdatedAt = $state<string | null>(null);
	let dirty = false;
	let clipFeedback = $state('');
	let clipFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

	let attachments = $state<Attachment[]>([]);
	// id -> object URL for image thumbnails. Attachments now live in R2 and are
	// fetched with the auth token, so they cannot be pointed at directly from an
	// <img src>. Every blob URL created here must be revoked, or the browser
	// holds the bytes for the life of the tab.
	let attUrls = $state<Record<number, string>>({});
	let previewing = $state<Attachment | null>(null);
	let dragOver = $state(false);
	let dragDepth = 0;

	// Only intervene for real file drags. Without this, dragging text inside the
	// editor would be hijacked too.
	function dragHasFiles(e: DragEvent): boolean {
		const types = e.dataTransfer?.types;
		if (!types) return false;
		return Array.from(types).includes('Files');
	}
	let shareOpen = $state(false);
	let moveError = $state('');
	let currentSize = $state('16px');
	let currentColor = $state('#f4ebdd');
	let currentFont = $state('Inter, Segoe UI, sans-serif');
	let savedRange: Range | null = null;

	let activeSectionEl = $state<HTMLElement | null>(null);
	let secShape = $state<'box' | 'circle'>('box');
	let secBorderStyle = $state<'solid' | 'dashed' | 'glow' | 'double'>('solid');
	let secBorderColor = $state('#e3a83f');
	let secBgColor = $state('rgba(30, 36, 48, 0.88)');

	let isRecording = $state(false);
	let dictationStatus = $state('');
	let webRecognition: any = null;
	let usingNativeDictation = false;
	let unlistenNativeText: UnlistenFn | null = null;
	let unlistenNativeReady: UnlistenFn | null = null;
	let unlistenNativeStop: UnlistenFn | null = null;

	function normalizeBodyHtml(raw: string): string {
		if (!raw) return '';
		// If it already looks like HTML from our rich editor, keep it
		if (/<(div|p|span|b|strong|i|em|u|ul|ol|li|br|a|h[1-6]|font)\b/i.test(raw)) {
			return raw;
		}
		// Escape legacy plain text and convert newlines to <br>
		return raw
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/\n/g, '<br>');
	}

	$effect(() => {
		const note = notesStore.activeNote;
		if (!note) {
			loadedNoteId = null;
			loadedUpdatedAt = null;
			dirty = false;
			title = '';
			attachments = [];
			previewing = null;
			activeSectionEl = null;
			return;
		}
		if (note.id !== loadedNoteId) {
			clearTimeout(saveTimer);
			loadedNoteId = note.id;
			loadedUpdatedAt = note.updated_at;
			dirty = false;
			title = note.title;
			previewing = null;
			activeSectionEl = null;
			shareOpen = false;
			moveError = '';
			if (editorEl) {
				editorEl.innerHTML = normalizeBodyHtml(note.body);
			}
			loadAttachments(note.id);
		} else if (
			note.updated_at !== loadedUpdatedAt &&
			!dirty &&
			!notesStore.hasPendingFor(note.id)
		) {
			// Remote update arrived (e.g., teammate edited this shared note on another device)
			loadedUpdatedAt = note.updated_at;
			title = note.title;
			if (editorEl) {
				const nextHtml = normalizeBodyHtml(note.body);
				if (editorEl.innerHTML !== nextHtml) {
					editorEl.innerHTML = nextHtml;
				}
			}
			loadAttachments(note.id);
		}
	});

	$effect(() => {
		if (editorEl && notesStore.activeNote && editorEl.innerHTML === '' && notesStore.activeNote.body) {
			editorEl.innerHTML = normalizeBodyHtml(notesStore.activeNote.body);
		}
	});

	$effect(() => {
		return () => {
			stopVoice();
		};
	});

	function revokeAttUrls() {
		for (const url of Object.values(attUrls)) revokeAttachmentUrl(url);
		attUrls = {};
	}

	async function loadAttachments(noteId: number) {
		revokeAttUrls();
		try {
			attachments = await apiListAttachments(noteId);
		} catch {
			attachments = [];
			return;
		}
		// Only images need bytes up front, for the thumbnail. PDFs and HTML are
		// fetched when the preview opens, so opening a note stays light.
		for (const att of attachments) {
			if (att.kind !== 'image') continue;
			if (notesStore.activeNoteId !== noteId) return; // moved on already
			try {
				const url = await apiAttachmentObjectUrl(att);
				if (notesStore.activeNoteId !== noteId) {
					revokeAttachmentUrl(url);
					return;
				}
				attUrls = { ...attUrls, [att.id]: url };
			} catch {
				// Leave this one without a thumbnail rather than failing the note.
			}
		}
	}

	function scheduleSave() {
		const id = notesStore.activeNoteId;
		if (id === null || !editorEl) return;
		if (notesStore.activeNote?.can_edit === false) return;
		dirty = true;
		const html = editorEl.innerHTML;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			dirty = false;
			notesStore.save(id, title, html);
			loadedUpdatedAt = notesStore.activeNote?.updated_at ?? loadedUpdatedAt;
		}, 500);
	}

	function flushNow() {
		const id = notesStore.activeNoteId;
		if (id === null || !editorEl || !dirty) return;
		if (notesStore.activeNote?.can_edit === false) return;
		clearTimeout(saveTimer);
		dirty = false;
		notesStore.save(id, title, editorEl.innerHTML);
		loadedUpdatedAt = notesStore.activeNote?.updated_at ?? loadedUpdatedAt;
	}

	function flashClip(msg: string) {
		clipFeedback = msg;
		clearTimeout(clipFeedbackTimer);
		clipFeedbackTimer = setTimeout(() => {
			clipFeedback = '';
		}, 1600);
	}

	async function writeClipboard(text: string): Promise<boolean> {
		if (!text) return false;
		if (navigator.clipboard && window.isSecureContext) {
			try {
				await navigator.clipboard.writeText(text);
				return true;
			} catch {
				// fall through to textarea fallback
			}
		}
		try {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.setAttribute('readonly', '');
			ta.style.position = 'fixed';
			ta.style.left = '-9999px';
			ta.style.opacity = '0';
			document.body.appendChild(ta);
			ta.focus();
			ta.select();
			ta.setSelectionRange(0, text.length);
			const ok = document.execCommand('copy');
			ta.remove();
			return ok;
		} catch {
			return false;
		}
	}

	function getSelectedRangeInEditor(): Range | null {
		if (!editorEl) return null;
		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0 && editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
			return sel.getRangeAt(0);
		}
		if (savedRange && editorEl.contains(savedRange.commonAncestorContainer)) {
			return savedRange;
		}
		return null;
	}

	function handleSelectAll() {
		if (!editorEl) return;
		editorEl.focus();
		const range = document.createRange();
		range.selectNodeContents(editorEl);
		const sel = window.getSelection();
		if (sel) {
			sel.removeAllRanges();
			sel.addRange(range);
		}
		savedRange = range.cloneRange();
		flashClip('Selected all');
	}

	async function handleCopy() {
		if (!editorEl) return;
		const range = getSelectedRangeInEditor();
		const hasSelection = Boolean(range && !range.collapsed && range.toString().length > 0);
		const text = hasSelection ? range!.toString() : (editorEl.innerText || '').trimEnd();
		if (!text) {
			flashClip('Nothing to copy');
			return;
		}
		const ok = await writeClipboard(text);
		flashClip(ok ? (hasSelection ? 'Copied selection' : 'Copied all') : 'Copy failed');
	}

	async function handleCut() {
		if (!editorEl || notesStore.activeNote?.can_edit === false) return;
		const range = getSelectedRangeInEditor();
		const hasSelection = Boolean(range && !range.collapsed && range.toString().length > 0);
		const text = hasSelection ? range!.toString() : (editorEl.innerText || '').trimEnd();
		if (!text) {
			flashClip('Nothing to cut');
			return;
		}
		const ok = await writeClipboard(text);
		if (!ok) {
			flashClip('Cut failed');
			return;
		}
		editorEl.focus();
		if (hasSelection && range) {
			const sel = window.getSelection();
			if (sel) {
				sel.removeAllRanges();
				sel.addRange(range);
			}
			range.deleteContents();
			range.collapse(true);
			savedRange = range.cloneRange();
		} else {
			editorEl.innerHTML = '';
			savedRange = null;
		}
		scheduleSave();
		flashClip(hasSelection ? 'Cut selection' : 'Cut all');
	}

	onMount(() => {
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') flushNow();
		};
		const onSelectionChange = () => {
			if (!editorEl) return;
			const sel = window.getSelection();
			if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
				savedRange = sel.getRangeAt(0).cloneRange();
				const anchorEl =
					sel.anchorNode?.nodeType === Node.ELEMENT_NODE
						? (sel.anchorNode as HTMLElement)
						: sel.anchorNode?.parentElement;
				if (anchorEl && editorEl.contains(anchorEl)) {
					const cs = window.getComputedStyle(anchorEl);
					if (cs.fontSize) currentSize = `${Math.round(parseFloat(cs.fontSize))}px`;
				}
			}
		};
		// File drops are handled on the window in the CAPTURE phase. Capture runs
		// before the target's own handling, so preventDefault here stops both the
		// browser navigating away to the dropped file and contenteditable swallowing
		// it. Dropping anywhere in the app attaches to the open note.
		const onWinDragEnter = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault();
			dragDepth += 1;
			dragOver = true;
		};
		const onWinDragOver = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault(); // required, or the drop event never fires
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
			dragOver = true;
		};
		const onWinDragLeave = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			// Counter, so moving between child elements doesn't kill the overlay.
			dragDepth = Math.max(0, dragDepth - 1);
			if (dragDepth === 0) dragOver = false;
		};
		const onWinDrop = (e: DragEvent) => {
			if (!dragHasFiles(e)) return;
			e.preventDefault();
			e.stopPropagation();
			dragDepth = 0;
			dragOver = false;
			const files = e.dataTransfer?.files;
			if (files && files.length > 0) ingestFiles(files);
		};
		window.addEventListener('dragenter', onWinDragEnter, true);
		window.addEventListener('dragover', onWinDragOver, true);
		window.addEventListener('dragleave', onWinDragLeave, true);
		window.addEventListener('drop', onWinDrop, true);
		window.addEventListener('pagehide', flushNow);
		document.addEventListener('visibilitychange', onVisibility);
		document.addEventListener('selectionchange', onSelectionChange);
		return () => {
			window.removeEventListener('dragenter', onWinDragEnter, true);
			window.removeEventListener('dragover', onWinDragOver, true);
			window.removeEventListener('dragleave', onWinDragLeave, true);
			window.removeEventListener('drop', onWinDrop, true);
			window.removeEventListener('pagehide', flushNow);
			document.removeEventListener('visibilitychange', onVisibility);
			document.removeEventListener('selectionchange', onSelectionChange);
			clearTimeout(saveTimer);
			clearTimeout(clipFeedbackTimer);
			revokeAttUrls();
		};
	});

	function handleDelete() {
		const id = notesStore.activeNoteId;
		if (id === null) return;
		notesStore.remove(id);
	}

	async function moveNote(raw: string) {
		const id = notesStore.activeNoteId;
		if (id === null) return;
		moveError = '';
		const target = raw === '' ? null : Number(raw);
		const ok = await notesStore.moveToFolder(id, target);
		void foldersStore.load();
		if (!ok) moveError = notesStore.lastError ?? 'Could not move the note.';
	}

	function insertTextAtCursor(text: string) {
		const clean = text.trim();
		if (!clean || !editorEl) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
			document.execCommand('insertText', false, `${clean} `);
		} else {
			editorEl.insertAdjacentHTML('beforeend', `${clean} `);
		}
		scheduleSave();
	}

	function applyInlineStyle(styleObj: Partial<CSSStyleDeclaration>, posterEffect?: string) {
		if (!editorEl) return;
		if (styleObj.fontSize) currentSize = styleObj.fontSize;
		if (styleObj.color) currentColor = styleObj.color;
		if (styleObj.fontFamily) currentFont = styleObj.fontFamily;

		editorEl.focus();
		const sel = window.getSelection();
		if (!sel) return;

		// Restore last known range inside the editor if iOS Safari dropped focus on tap/drag
		if (sel.rangeCount === 0 || !editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
			if (savedRange && editorEl.contains(savedRange.commonAncestorContainer)) {
				sel.removeAllRanges();
				sel.addRange(savedRange);
			} else {
				const endRange = document.createRange();
				endRange.selectNodeContents(editorEl);
				endRange.collapse(false);
				sel.removeAllRanges();
				sel.addRange(endRange);
			}
		}

		const range = sel.getRangeAt(0);
		if (!editorEl.contains(range.commonAncestorContainer)) return;

		// Reuse an existing styled <span> when scrubbing font size / tweaking style so we don't nest spans
		const existingSpan = (() => {
			const container =
				range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
					? (range.commonAncestorContainer as HTMLElement)
					: range.commonAncestorContainer.parentElement;
			if (!container || container === editorEl || container.tagName !== 'SPAN') return null;
			if (range.collapsed && container.textContent === '\u200B') return container;
			if (!range.collapsed && range.toString() === container.textContent) return container;
			return null;
		})();

		if (existingSpan) {
			Object.assign(existingSpan.style, styleObj);
			if (posterEffect !== undefined) {
				existingSpan.dataset.poster = posterEffect;
				existingSpan.className = posterEffect === 'none' ? '' : `nn-poster-${posterEffect}`;
			}
			savedRange = range.cloneRange();
			scheduleSave();
			return;
		}

		const span = document.createElement('span');
		Object.assign(span.style, styleObj);
		if (posterEffect !== undefined) {
			span.dataset.poster = posterEffect;
			span.className = posterEffect === 'none' ? '' : `nn-poster-${posterEffect}`;
		}

		if (range.collapsed) {
			span.innerHTML = '\u200B';
			range.insertNode(span);
			const newRange = document.createRange();
			newRange.setStart(span.firstChild!, 1);
			newRange.collapse(true);
			sel.removeAllRanges();
			sel.addRange(newRange);
			savedRange = newRange.cloneRange();
		} else {
			const frag = range.extractContents();
			span.appendChild(frag);
			range.insertNode(span);
			const newRange = document.createRange();
			newRange.selectNodeContents(span);
			sel.removeAllRanges();
			sel.addRange(newRange);
			savedRange = newRange.cloneRange();
		}
		scheduleSave();
	}

	function insertSection(shape: 'box' | 'circle') {
		if (!editorEl) return;
		editorEl.focus();

		const sec = document.createElement('div');
		sec.className = `nn-section ${shape === 'circle' ? 'nn-circle' : 'nn-box'}`;
		sec.dataset.shape = shape;
		sec.dataset.borderStyle = 'solid';
		sec.dataset.borderColor = '#e3a83f';
		sec.dataset.bgColor = 'rgba(30, 36, 48, 0.88)';
		sec.style.borderColor = '#e3a83f';
		sec.style.backgroundColor = 'rgba(30, 36, 48, 0.88)';
		sec.innerHTML = 'Write inside this section…';

		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
			const range = sel.getRangeAt(0);
			range.collapse(false);
			range.insertNode(sec);
			const after = document.createElement('div');
			after.innerHTML = '<br>';
			sec.after(after);
		} else {
			editorEl.appendChild(sec);
		}

		selectSection(sec);
		scheduleSave();
	}

	function selectSection(sec: HTMLElement | null) {
		if (activeSectionEl && activeSectionEl !== sec) {
			activeSectionEl.classList.remove('nn-selected');
		}
		activeSectionEl = sec;
		if (sec) {
			sec.classList.add('nn-selected');
			secShape = (sec.dataset.shape as 'box' | 'circle') || 'box';
			secBorderStyle =
				(sec.dataset.borderStyle as 'solid' | 'dashed' | 'glow' | 'double') || 'solid';
			secBorderColor = sec.dataset.borderColor || '#e3a83f';
			secBgColor = sec.dataset.bgColor || 'rgba(30, 36, 48, 0.88)';
		}
	}

	function updateActiveSection() {
		const sec = activeSectionEl;
		if (!sec) return;
		sec.dataset.shape = secShape;
		sec.dataset.borderStyle = secBorderStyle;
		sec.dataset.borderColor = secBorderColor;
		sec.dataset.bgColor = secBgColor;

		sec.classList.remove('nn-box', 'nn-circle', 'nn-b-solid', 'nn-b-dashed', 'nn-b-glow', 'nn-b-double');
		sec.classList.add(secShape === 'circle' ? 'nn-circle' : 'nn-box');
		sec.classList.add(`nn-b-${secBorderStyle}`);

		sec.style.borderColor = secBorderColor;
		sec.style.backgroundColor = secBgColor;
		if (secBorderStyle === 'glow') {
			sec.style.boxShadow = `0 0 18px ${secBorderColor}66, inset 0 0 12px ${secBorderColor}22`;
		} else {
			sec.style.boxShadow = '';
		}
		scheduleSave();
	}

	function deleteActiveSection() {
		if (!activeSectionEl) return;
		activeSectionEl.remove();
		activeSectionEl = null;
		scheduleSave();
	}

	function handleEditorClick(e: MouseEvent) {
		const target = e.target as HTMLElement | null;
		if (!target) return;

		// Toggle checklist checkbox if clicked
		if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox') {
			const cb = target as HTMLInputElement;
			if (cb.checked) {
				cb.setAttribute('checked', 'checked');
			} else {
				cb.removeAttribute('checked');
			}
			scheduleSave();
			return;
		}

		const sec = target.closest('.nn-section') as HTMLElement | null;
		selectSection(sec);
	}

	function applyFormat(action: string) {
		if (!editorEl && action !== 'attach' && action !== 'voice') return;
		switch (action) {
			case 'bold':
				editorEl?.focus();
				document.execCommand('bold');
				scheduleSave();
				break;
			case 'italic':
				editorEl?.focus();
				document.execCommand('italic');
				scheduleSave();
				break;
			case 'underline':
				editorEl?.focus();
				document.execCommand('underline');
				scheduleSave();
				break;
			case 'link': {
				const url = window.prompt('Enter URL:', 'https://');
				if (url) {
					editorEl?.focus();
					document.execCommand('createLink', false, url);
					scheduleSave();
				}
				break;
			}
			case 'list':
				editorEl?.focus();
				document.execCommand('insertUnorderedList');
				scheduleSave();
				break;
			case 'checklist':
				editorEl?.focus();
				document.execCommand(
					'insertHTML',
					false,
					'<div class="nn-check"><input type="checkbox" /> <span>Task item</span></div>'
				);
				scheduleSave();
				break;
			case 'section-box':
				insertSection('box');
				break;
			case 'section-circle':
				insertSection('circle');
				break;
			case 'attach':
				fileInputEl?.click();
				break;
			case 'voice':
				if (isRecording) {
					stopVoice();
				} else {
					startVoice();
				}
				break;
		}
	}

	function classifyFile(file: File): { kind: AttachmentKind; mime: string } | null {
		const name = file.name.toLowerCase();
		if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name)) {
			return { kind: 'image', mime: file.type || 'image/png' };
		}
		if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
			return { kind: 'pdf', mime: 'application/pdf' };
		}
		if (file.type === 'text/html' || /\.(html?|xhtml)$/.test(name)) {
			return { kind: 'html', mime: 'text/html' };
		}
		return null;
	}

	function arrayBufferToBase64(buf: ArrayBuffer): string {
		const bytes = new Uint8Array(buf);
		let binary = '';
		const chunk = 0x8000;
		for (let i = 0; i < bytes.length; i += chunk) {
			binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
		}
		return btoa(binary);
	}

	async function ingestFiles(files: FileList | File[]) {
		const noteId = notesStore.activeNoteId;
		if (noteId === null) return;

		for (const file of Array.from(files)) {
			const info = classifyFile(file);
			if (!info) continue;
			const buf = await file.arrayBuffer();
			const dataBase64 = arrayBufferToBase64(buf);
			const saved = await apiAddAttachment({
				noteId,
				filename: file.name || `attachment.${info.kind}`,
				mimeType: info.mime,
				kind: info.kind,
				dataBase64,
				sizeBytes: file.size
			});
			attachments = [...attachments, saved];
			// A freshly saved attachment is not covered by loadAttachments, so its
			// thumbnail URL is built here; otherwise it renders as a blank badge.
			if (saved.kind === 'image') {
				try {
					const url = await apiAttachmentObjectUrl(saved);
					attUrls = { ...attUrls, [saved.id]: url };
				} catch {
					// No thumbnail, but the attachment itself is saved.
				}
			}
		}
	}

	async function removeAttachment(e: MouseEvent, id: number) {
		e.stopPropagation();
		await apiDeleteAttachment(id);
		attachments = attachments.filter((a) => a.id !== id);
		revokeAttachmentUrl(attUrls[id]);
		const { [id]: _removed, ...rest } = attUrls;
		attUrls = rest;
		if (previewing?.id === id) {
			previewing = null;
		}
	}

	function handlePaste(e: ClipboardEvent) {
		const items = e.clipboardData?.items;
		if (!items) return;
		const files: File[] = [];
		for (const item of Array.from(items)) {
			if (item.kind === 'file') {
				const f = item.getAsFile();
				if (f) files.push(f);
			}
		}
		if (files.length > 0) {
			e.preventDefault();
			ingestFiles(files);
		}
	}

	function formatSize(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	async function startNativeDictation() {
		usingNativeDictation = true;
		isRecording = true;
		dictationStatus = 'Starting Windows mic…';

		unlistenNativeReady = await listen('dictation-ready', () => {
			dictationStatus = 'Listening (Windows Speech)…';
		});
		unlistenNativeText = await listen<string>('dictation-text', (ev) => {
			if (ev.payload) {
				insertTextAtCursor(ev.payload);
			}
		});
		unlistenNativeStop = await listen('dictation-stopped', () => {
			isRecording = false;
			usingNativeDictation = false;
			dictationStatus = '';
		});

		try {
			await invoke('start_dictation');
		} catch (err) {
			isRecording = false;
			usingNativeDictation = false;
			dictationStatus = `Mic error: ${err}`;
		}
	}

	function startVoice() {
		const SpeechRec =
			(window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

		if (!SpeechRec) {
			startNativeDictation();
			return;
		}

		try {
			const rec = new SpeechRec();
			rec.continuous = true;
			rec.interimResults = false;
			rec.lang = 'en-US';
			webRecognition = rec;
			isRecording = true;
			dictationStatus = 'Listening…';

			rec.onresult = (event: any) => {
				for (let i = event.resultIndex; i < event.results.length; i++) {
					if (event.results[i].isFinal) {
						insertTextAtCursor(event.results[i][0].transcript);
					}
				}
			};

			rec.onerror = (ev: any) => {
				if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
					stopVoice();
					startNativeDictation();
				} else {
					dictationStatus = `Speech: ${ev?.error ?? 'error'}`;
				}
			};

			rec.onend = () => {
				if (isRecording && !usingNativeDictation) {
					isRecording = false;
					dictationStatus = '';
				}
			};

			rec.start();
		} catch {
			startNativeDictation();
		}
	}

	async function stopVoice() {
		isRecording = false;
		dictationStatus = '';

		if (webRecognition) {
			try {
				webRecognition.stop();
			} catch {
				// ignore
			}
			webRecognition = null;
		}

		if (usingNativeDictation) {
			usingNativeDictation = false;
			try {
				await invoke('stop_dictation');
			} catch {
				// ignore
			}
		}

		unlistenNativeText?.();
		unlistenNativeReady?.();
		unlistenNativeStop?.();
		unlistenNativeText = null;
		unlistenNativeReady = null;
		unlistenNativeStop = null;
	}
</script>

{#if notesStore.activeNote}
	{@const active = notesStore.activeNote}
	<section class="editor">
		<header class="editor-header">
			<button class="back-btn" type="button" onclick={onback} aria-label="Back to notes">
				<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8">
					<path d="M11 3.5 L5.5 9 L11 14.5" />
				</svg>
			</button>
			<div class="editor-header-main">
				<input
					class="editor-title"
					bind:value={title}
					oninput={scheduleSave}
					readonly={active.can_edit === false}
					placeholder="Untitled"
				/>
				<div class="editor-meta">
					<span>{formatTimestamp(active.updated_at)}</span>
					<span class="meta-dot" aria-hidden="true">•</span>
					{#if active.is_shared}
						<span class="shared-note">
							Shared by {active.owner_email ?? 'another account'}{active.can_edit === false
								? ' (view only)'
								: ''}
						</span>
					{:else}
						<select
							class="folder-move"
							value={active.notebook_id ?? ''}
							onchange={(e) => moveNote(e.currentTarget.value)}
							aria-label="Move note to folder"
							title="Folder"
						>
							<option value="">No folder</option>
							{#each foldersStore.folders.filter((f) => !f.is_shared) as folder (folder.id)}
								<option value={folder.id}>{folder.name}</option>
							{/each}
						</select>
					{/if}
				</div>
				{#if moveError}
					<div class="move-error">{moveError}</div>
				{/if}
			</div>
			<div class="editor-actions">
				<span
					class="save-status"
					class:pending={notesStore.hasPending}
					class:error={notesStore.lastError}
					title={notesStore.lastError ?? ''}
				>
					{#if notesStore.saving}
						Saving…
					{:else if notesStore.hasPending}
						{notesStore.offline ? 'Saved on device' : 'Syncing…'}
					{:else if notesStore.lastError}
						Sync error
					{:else}
						Saved
					{/if}
				</span>
				{#if !active.is_shared}
					<button
						class="share-note-btn"
						type="button"
						onclick={() => (shareOpen = true)}
						aria-label="Share note"
						title="Share note with an email"
					>
						<svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
							<circle cx="13.2" cy="4.4" r="2.1" />
							<circle cx="4.8" cy="9" r="2.1" />
							<circle cx="13.2" cy="13.6" r="2.1" />
							<line x1="6.7" y1="8" x2="11.3" y2="5.6" />
							<line x1="6.7" y1="10" x2="11.3" y2="12.4" />
						</svg>
					</button>
				{/if}
				{#if !active.is_shared}
					<button class="delete-btn" type="button" onclick={handleDelete} aria-label="Delete note">
						<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4">
							<path d="M4 6 H14" />
							<path d="M6.5 6 V4.5 A1 1 0 0 1 7.5 3.5 H10.5 A1 1 0 0 1 11.5 4.5 V6" />
							<path d="M5.5 6 L6.2 14.5 A1 1 0 0 0 7.2 15.5 H10.8 A1 1 0 0 0 11.8 14.5 L12.5 6" />
						</svg>
					</button>
				{/if}
			</div>
		</header>

		{#if shareOpen}
			<ShareSheet
				kind="note"
				targetId={active.id}
				title={title || 'Untitled'}
				onclose={() => (shareOpen = false)}
			/>
		{/if}

		{#if activeSectionEl}
			<div class="section-style-bar">
				<span class="sec-label">Section Style:</span>
				<button
					type="button"
					class="sec-chip"
					class:active={secShape === 'box'}
					onclick={() => {
						secShape = 'box';
						updateActiveSection();
					}}
				>
					Square Box
				</button>
				<button
					type="button"
					class="sec-chip"
					class:active={secShape === 'circle'}
					onclick={() => {
						secShape = 'circle';
						updateActiveSection();
					}}
				>
					Circle / Pill
				</button>

				<select
					class="sec-select"
					aria-label="Border Style"
					bind:value={secBorderStyle}
					onchange={updateActiveSection}
				>
					<option value="solid">Solid Border</option>
					<option value="dashed">Dashed Border</option>
					<option value="glow">Neon Glow Border</option>
					<option value="double">Double Border</option>
				</select>

				<span class="sec-sub">Border:</span>
				{#each SECTION_BORDERS as bcol (bcol)}
					<button
						type="button"
						class="sec-dot"
						class:active={secBorderColor === bcol}
						style="background: {bcol};"
						aria-label="Border color {bcol}"
						onclick={() => {
							secBorderColor = bcol;
							updateActiveSection();
						}}
					></button>
				{/each}

				<span class="sec-sub">Bg:</span>
				<select
					class="sec-select"
					aria-label="Section Background"
					bind:value={secBgColor}
					onchange={updateActiveSection}
				>
					{#each SECTION_BGS as bg (bg.label)}
						<option value={bg.value}>{bg.label}</option>
					{/each}
				</select>

				<button type="button" class="sec-del" onclick={deleteActiveSection}>Remove</button>
			</div>
		{:else}
			<div class="quick-clip-bar" role="toolbar" aria-label="Text selection and clipboard actions">
				<button
					type="button"
					class="clip-btn"
					onmousedown={(e) => e.preventDefault()}
					onclick={handleSelectAll}
					title="Select all text in this note"
				>
					<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
						<rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke-dasharray="2.5 1.5" />
						<line x1="5" y1="6" x2="11" y2="6" />
						<line x1="5" y1="8.5" x2="11" y2="8.5" />
						<line x1="5" y1="11" x2="9" y2="11" />
					</svg>
					<span>Select All</span>
				</button>
				<button
					type="button"
					class="clip-btn"
					onmousedown={(e) => e.preventDefault()}
					onclick={handleCopy}
					title="Copy selected text (or entire note if nothing selected)"
				>
					<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
						<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
						<path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" />
					</svg>
					<span>Copy</span>
				</button>
				{#if active.can_edit !== false}
					<button
						type="button"
						class="clip-btn"
						onmousedown={(e) => e.preventDefault()}
						onclick={handleCut}
						title="Cut selected text (or entire note if nothing selected)"
					>
						<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
							<circle cx="4.5" cy="11.5" r="2" />
							<circle cx="11.5" cy="11.5" r="2" />
							<line x1="5.7" y1="9.8" x2="11.5" y2="2.5" />
							<line x1="10.3" y1="9.8" x2="4.5" y2="2.5" />
						</svg>
						<span>Cut</span>
					</button>
				{/if}
				{#if clipFeedback}
					<span class="clip-feedback" aria-live="polite">{clipFeedback}</span>
				{/if}
			</div>
		{/if}

		<div
			class="editor-body-wrap"
			class:drag-over={dragOver}
			role="region"
			aria-label="Note content and attachments"
		>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="editor-body"
				contenteditable={active.can_edit !== false ? 'true' : 'false'}
				bind:this={editorEl}
				oninput={scheduleSave}
				onpaste={handlePaste}
				onclick={handleEditorClick}
				data-placeholder="Start writing, style poster titles, insert Box/Circle sections, or drop PDF / HTML / Images…"
			></div>

			{#if attachments.length > 0}
				<div class="attachments-strip">
					{#each attachments as att (att.id)}
						<div
							class="att-card {att.kind}"
							role="button"
							tabindex="0"
							onclick={() => (previewing = att)}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									previewing = att;
								}
							}}
						>
							{#if att.kind === 'image' && attUrls[att.id]}
								<img src={attUrls[att.id]} alt={att.filename} class="att-thumb" />
							{:else if att.kind === 'image'}
								<div class="att-badge image">IMG</div>
							{:else}
								<div class="att-badge {att.kind}">{att.kind.toUpperCase()}</div>
							{/if}
							<div class="att-info">
								<span class="att-name">{att.filename}</span>
								<span class="att-size">{formatSize(att.size_bytes)}</span>
							</div>
							<button
								type="button"
								class="att-del"
								aria-label="Remove {att.filename}"
								onclick={(e) => removeAttachment(e, att.id)}
							>
								✕
							</button>
						</div>
					{/each}
				</div>
			{/if}

			{#if dragOver}
				<div class="drop-overlay">Drop PDF, HTML, or Image to attach</div>
			{/if}
		</div>

		<input
			bind:this={fileInputEl}
			type="file"
			accept="image/*,.pdf,.html,.htm"
			multiple
			class="hidden-file-input"
			onchange={(e) => {
				const input = e.currentTarget;
				if (input.files) ingestFiles(input.files);
				input.value = '';
			}}
		/>

		{#if active.can_edit !== false}
			<MobileStyleRail
				{currentSize}
				{currentColor}
				{currentFont}
				onsize={(fontSize) => applyInlineStyle({ fontSize })}
				oncolor={(color) => applyInlineStyle({ color })}
				onfont={(fontFamily) => applyInlineStyle({ fontFamily })}
			/>

			<EditorToolbar
				onaction={applyFormat}
				onfont={(fontFamily) => applyInlineStyle({ fontFamily })}
				onsize={(fontSize) => applyInlineStyle({ fontSize })}
				oncolor={(color) => applyInlineStyle({ color })}
				onposter={(effect) => applyInlineStyle({}, effect)}
				{isRecording}
				{dictationStatus}
			/>
		{/if}
	</section>
{:else}
	<section class="editor empty">
		<p>Select a note or create a new one.</p>
	</section>
{/if}

{#if previewing}
	<AttachmentPreviewModal attachment={previewing} onclose={() => (previewing = null)} />
{/if}

<style>
	.editor {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--bg-app);
		overflow: hidden;
	}

	.editor.empty {
		align-items: center;
		justify-content: center;
		color: var(--text-secondary);
	}

	.editor-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 20px 28px 12px;
		flex-shrink: 0;
	}

	.editor-header-main {
		flex: 1;
		min-width: 0;
	}

	.editor-title {
		width: 100%;
		font-size: 1.45rem;
		font-weight: 700;
		color: var(--text-primary);
		padding: 0;
	}

	.editor-meta {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		font-size: 0.78rem;
		color: var(--text-secondary);
		margin-top: 4px;
		min-width: 0;
	}

	.meta-dot {
		opacity: 0.5;
	}

	.folder-move {
		max-width: 190px;
		font-size: 0.75rem;
		color: var(--accent-gold);
		background: rgba(227, 168, 63, 0.1);
		border: 1px solid rgba(227, 168, 63, 0.3);
		border-radius: 999px;
		padding: 1px 6px;
		cursor: pointer;
		text-overflow: ellipsis;
	}

	.folder-move:focus {
		outline: none;
		border-color: var(--accent-gold);
	}

	.shared-note {
		color: #8fd3ff;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.move-error {
		margin-top: 4px;
		font-size: 0.72rem;
		color: #ff9b9b;
	}

	.share-note-btn {
		color: var(--text-secondary);
		padding: 6px;
		border-radius: 6px;
	}

	.share-note-btn:hover {
		color: var(--accent-gold);
		background: var(--bg-card);
	}

	.delete-btn {
		color: var(--text-secondary);
		padding: 6px;
		border-radius: 6px;
	}

	.delete-btn:hover {
		color: #e17e7e;
		background: var(--bg-card);
	}

	.back-btn {
		display: none;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		flex-shrink: 0;
		border-radius: 9px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
	}

	.back-btn:hover {
		color: var(--accent-gold);
		border-color: var(--accent-gold);
	}

	.editor-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}

	.save-status {
		font-size: 0.72rem;
		color: var(--text-secondary);
		white-space: nowrap;
	}

	.save-status.pending {
		color: var(--accent-gold);
	}

	.save-status.error {
		color: #ff9b9b;
	}

	.quick-clip-bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		padding: 6px 28px 10px;
		border-bottom: 1px solid var(--border-subtle);
		flex-shrink: 0;
	}

	.clip-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 10px;
		border-radius: 7px;
		font-size: 0.76rem;
		font-weight: 600;
		color: var(--text-primary);
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		transition:
			border-color 0.15s ease,
			color 0.15s ease,
			background-color 0.15s ease;
	}

	.clip-btn:hover,
	.clip-btn:active {
		border-color: var(--accent-gold);
		color: var(--accent-gold);
		background: var(--bg-card-hover);
	}

	.clip-feedback {
		margin-left: auto;
		font-size: 0.74rem;
		font-weight: 600;
		color: #a8e6b6;
		background: rgba(52, 199, 89, 0.12);
		border: 1px solid rgba(52, 199, 89, 0.35);
		border-radius: 999px;
		padding: 2px 9px;
	}

	.section-style-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 8px 28px;
		background: rgba(227, 168, 63, 0.08);
		border-top: 1px solid rgba(227, 168, 63, 0.25);
		border-bottom: 1px solid rgba(227, 168, 63, 0.25);
	}

	.sec-label {
		font-size: 0.76rem;
		font-weight: 700;
		color: var(--accent-gold);
		margin-right: 4px;
	}

	.sec-sub {
		font-size: 0.74rem;
		color: var(--text-secondary);
		margin-left: 4px;
	}

	.sec-chip {
		padding: 3px 9px;
		border-radius: 6px;
		font-size: 0.75rem;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
	}

	.sec-chip.active {
		border-color: var(--accent-gold);
		color: var(--accent-gold);
		background: rgba(227, 168, 63, 0.14);
	}

	.sec-select {
		height: 25px;
		padding: 0 6px;
		border-radius: 6px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.74rem;
	}

	.sec-dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		border: 1.5px solid rgba(255, 255, 255, 0.25);
	}

	.sec-dot.active {
		border-color: #ffffff;
		transform: scale(1.2);
	}

	.sec-del {
		margin-left: auto;
		padding: 3px 8px;
		border-radius: 6px;
		font-size: 0.74rem;
		color: #e17e7e;
		border: 1px solid rgba(225, 126, 126, 0.35);
	}

	.sec-del:hover {
		background: rgba(225, 126, 126, 0.15);
	}

	.editor-body-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		transition: box-shadow 0.15s ease;
	}

	.editor-body-wrap.drag-over {
		box-shadow: inset 0 0 0 2px var(--accent-gold);
	}

	.editor-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 20px 28px;
		font-size: 16px;
		line-height: 1.6;
		color: var(--text-primary);
		outline: none;
		word-break: break-word;
	}

	.editor-body:empty::before {
		content: attr(data-placeholder);
		color: var(--text-secondary);
		opacity: 0.45;
		pointer-events: none;
	}

	/* Poster / Video Text Effects inside rich editor */
	.editor-body :global(.nn-poster-glow) {
		text-shadow:
			0 0 10px currentColor,
			0 0 24px currentColor;
		letter-spacing: 0.04em;
	}

	.editor-body :global(.nn-poster-shadow3d) {
		text-shadow:
			2px 2px 0 rgba(0, 0, 0, 0.85),
			4px 4px 0 rgba(227, 168, 63, 0.45),
			6px 6px 14px rgba(0, 0, 0, 0.7);
		letter-spacing: 0.03em;
	}

	.editor-body :global(.nn-poster-gradient) {
		background: linear-gradient(135deg, #fff5d6 0%, #f5b942 45%, #ff5c77 100%);
		-webkit-background-clip: text;
		background-clip: text;
		-webkit-text-fill-color: transparent;
		font-weight: 900;
		letter-spacing: 0.03em;
	}

	.editor-body :global(.nn-poster-outline) {
		-webkit-text-stroke: 1.5px currentColor;
		color: transparent;
		font-weight: 900;
		letter-spacing: 0.04em;
	}

	/* Website-style Box & Circle Section Markers */
	.editor-body :global(.nn-section) {
		margin: 14px 0;
		padding: 16px 20px;
		border: 2px solid #e3a83f;
		transition: box-shadow 0.15s ease;
	}

	.editor-body :global(.nn-section.nn-box) {
		border-radius: 12px;
	}

	.editor-body :global(.nn-section.nn-circle) {
		border-radius: 999px;
		padding: 18px 28px;
		text-align: center;
	}

	.editor-body :global(.nn-section.nn-b-solid) {
		border-style: solid;
	}

	.editor-body :global(.nn-section.nn-b-dashed) {
		border-style: dashed;
	}

	.editor-body :global(.nn-section.nn-b-double) {
		border-style: double;
		border-width: 4px;
	}

	.editor-body :global(.nn-section.nn-selected) {
		outline: 2px dashed rgba(255, 255, 255, 0.45);
		outline-offset: 3px;
	}

	.editor-body :global(.nn-check) {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 4px 0;
	}

	.editor-body :global(a) {
		color: #00c7ff;
		text-decoration: underline;
	}

	.attachments-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		padding: 12px 28px 16px;
		border-top: 1px solid var(--border-subtle);
		background: rgba(28, 21, 14, 0.55);
		max-height: 160px;
		overflow-y: auto;
	}

	.att-card {
		display: flex;
		align-items: center;
		gap: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		border-radius: 10px;
		padding: 6px 10px;
		cursor: pointer;
		max-width: 240px;
		transition:
			border-color 0.15s ease,
			box-shadow 0.15s ease;
	}

	.att-card:hover {
		border-color: var(--accent-gold);
		box-shadow: 0 0 12px rgba(227, 168, 63, 0.25);
	}

	.att-thumb {
		width: 34px;
		height: 34px;
		object-fit: cover;
		border-radius: 6px;
		flex-shrink: 0;
	}

	.att-badge {
		width: 34px;
		height: 34px;
		border-radius: 6px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 0.65rem;
		font-weight: 700;
		flex-shrink: 0;
	}

	.att-badge.pdf {
		background: rgba(225, 126, 126, 0.2);
		color: #e17e7e;
	}

	.att-badge.html {
		background: rgba(126, 166, 225, 0.2);
		color: #7ea6e1;
	}

	.att-info {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.att-name {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.att-size {
		font-size: 0.7rem;
		color: var(--text-secondary);
	}

	.att-del {
		margin-left: 2px;
		font-size: 0.75rem;
		color: var(--text-secondary);
		padding: 2px 4px;
		border-radius: 4px;
		flex-shrink: 0;
	}

	.att-del:hover {
		color: #e17e7e;
		background: rgba(225, 126, 126, 0.15);
	}

	.drop-overlay {
		position: absolute;
		inset: 12px;
		border: 2px dashed var(--accent-gold);
		border-radius: 12px;
		background: rgba(23, 17, 11, 0.82);
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 1rem;
		font-weight: 600;
		color: var(--accent-gold);
		pointer-events: none;
	}

	.hidden-file-input {
		display: none;
	}

	@media (max-width: 768px) {
		.editor-header {
			gap: 10px;
			padding: calc(10px + env(safe-area-inset-top, 0px)) 14px 8px;
		}

		.back-btn {
			display: flex;
		}

		.editor-title {
			font-size: 1.2rem;
		}

		.editor-meta {
			font-size: 0.72rem;
		}

		.save-status {
			display: none;
		}

		.editor-actions {
			gap: 4px;
		}

		.quick-clip-bar {
			padding: 4px 14px 8px;
			gap: 6px;
		}

		.clip-btn {
			height: 30px;
			padding: 0 10px;
			font-size: 0.75rem;
		}

		.section-style-bar {
			padding: 8px 14px;
			gap: 5px;
		}

		.editor-body {
			padding: 14px 54px 14px 16px;
		}

		.attachments-strip {
			padding: 10px 16px 12px;
			max-height: 128px;
		}

		.att-card {
			max-width: 100%;
		}

		.editor :global(.toolbar) {
			padding: 6px 10px calc(8px + env(safe-area-inset-bottom, 0px));
		}

		.editor :global(.toolbar-row) {
			flex-wrap: nowrap;
			overflow-x: auto;
			overflow-y: hidden;
			scrollbar-width: none;
			-webkit-overflow-scrolling: touch;
		}

		.editor :global(.toolbar-row::-webkit-scrollbar) {
			display: none;
		}

		.editor :global(.toolbar-row > *) {
			flex-shrink: 0;
		}

		.editor :global(.dictation-status) {
			margin-left: 0;
		}
	}
</style>
