<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		apiBotChat,
		apiBotLiveToken,
		apiBotStatus,
		apiBotTool,
		getLocalGeminiKey,
		isCloudActive,
		setLocalGeminiKey,
		type BotAction
	} from '../api';
	import { notesStore } from '../stores/notes.svelte';
	import { foldersStore } from '../stores/folders.svelte';

	interface ChatMessage {
		id: number;
		role: 'user' | 'bot' | 'system';
		text: string;
		actions?: BotAction[];
	}

	const QUICK_PROMPTS = [
		'Organize my notes into folders',
		'Summarize my open note',
		'List my shared notes'
	];

	let open = $state(false);
	let showSettings = $state(false);
	let hasServerKey = $state(false);
	let apiKeyInput = $state(getLocalGeminiKey());
	let input = $state('');
	let busy = $state(false);
	let error = $state('');
	let interactionId = $state<string | null>(null);
	let messages = $state<ChatMessage[]>([
		{
			id: 1,
			role: 'bot',
			text: 'Hi! I’m NoteBot. Type an instruction or tap Live Voice to organize folders, summarize plans, or update your notes.'
		}
	]);
	let nextMsgId = 2;
	let feedEl: HTMLDivElement | undefined = $state();

	// Live Voice (Gemini 4 Live WebSocket) state
	let liveActive = $state(false);
	let liveConnecting = $state(false);
	let liveStatus = $state('');
	let liveWs: WebSocket | null = null;
	let micStream: MediaStream | null = null;
	let inputAudioCtx: AudioContext | null = null;
	let outputAudioCtx: AudioContext | null = null;
	let processorNode: ScriptProcessorNode | null = null;
	let nextPlayTime = 0;
	let activeSources: AudioBufferSourceNode[] = [];
	let currentUserTranscriptId: number | null = null;
	let currentBotTranscriptId: number | null = null;

	function scrollFeed() {
		requestAnimationFrame(() => {
			if (feedEl) feedEl.scrollTop = feedEl.scrollHeight;
		});
	}

	function pushMessage(role: ChatMessage['role'], text: string, actions?: BotAction[]): number {
		const id = nextMsgId++;
		messages = [...messages, { id, role, text, actions }];
		scrollFeed();
		return id;
	}

	function appendToMessage(id: number, chunk: string) {
		messages = messages.map((m) => (m.id === id ? { ...m, text: m.text + chunk } : m));
		scrollFeed();
	}

	async function toggleOpen() {
		open = !open;
		if (open && isCloudActive()) {
			try {
				const st = await apiBotStatus();
				hasServerKey = st.hasServerKey;
				if (!hasServerKey && !getLocalGeminiKey()) {
					showSettings = true;
				}
			} catch {
				// ignore status errors
			}
			scrollFeed();
		}
	}

	function saveKey(e: SubmitEvent) {
		e.preventDefault();
		setLocalGeminiKey(apiKeyInput);
		showSettings = false;
		error = '';
		pushMessage('system', apiKeyInput.trim() ? 'Gemini API key saved on this device.' : 'Local Gemini API key cleared.');
	}

	async function sendText(promptText?: string) {
		const text = (promptText ?? input).trim();
		if (!text || busy) return;
		error = '';
		if (!promptText) input = '';

		// If Gemini 4 Live session is open, send text directly into the live session!
		if (liveActive && liveWs && liveWs.readyState === WebSocket.OPEN) {
			pushMessage('user', text);
			currentUserTranscriptId = null;
			currentBotTranscriptId = null;
			liveWs.send(JSON.stringify({ realtimeInput: { text } }));
			return;
		}

		pushMessage('user', text);
		busy = true;
		try {
			const res = await apiBotChat(text, interactionId, notesStore.activeNoteId);
			interactionId = res.interactionId;
			pushMessage('bot', res.reply, res.actions.length ? res.actions : undefined);
			if (res.mutated) {
				await Promise.all([notesStore.load(true), foldersStore.load()]);
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			error = msg;
			if (msg.toLowerCase().includes('api key')) {
				showSettings = true;
			}
		} finally {
			busy = false;
		}
	}

	// --- Audio Helpers for Gemini 4 Live (16kHz PCM in / 24kHz PCM out) ---

	function floatTo16BitPcmBase64(float32: Float32Array, inputSampleRate: number): string {
		const targetRate = 16000;
		const ratio = inputSampleRate / targetRate;
		const outLen = Math.max(1, Math.floor(float32.length / ratio));
		const pcm = new Int16Array(outLen);
		for (let i = 0; i < outLen; i++) {
			const idx = Math.min(float32.length - 1, Math.floor(i * ratio));
			const s = Math.max(-1, Math.min(1, float32[idx]));
			pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
		}
		const bytes = new Uint8Array(pcm.buffer);
		let bin = '';
		for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
		return btoa(bin);
	}

	function stopPlaybackQueue() {
		for (const src of activeSources) {
			try {
				src.stop();
			} catch {
				// ignore
			}
		}
		activeSources = [];
		if (outputAudioCtx) nextPlayTime = outputAudioCtx.currentTime;
	}

	function playPcm24kBase64(b64: string) {
		if (!outputAudioCtx) {
			const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
			outputAudioCtx = new AudioCtx({ sampleRate: 24000 });
			nextPlayTime = outputAudioCtx.currentTime;
		}
		if (outputAudioCtx.state === 'suspended') {
			void outputAudioCtx.resume();
		}
		const bin = atob(b64);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		const pcm = new Int16Array(bytes.buffer);
		const float32 = new Float32Array(pcm.length);
		for (let i = 0; i < pcm.length; i++) float32[i] = pcm[i] / 32768;

		const buffer = outputAudioCtx.createBuffer(1, float32.length, 24000);
		buffer.getChannelData(0).set(float32);

		const src = outputAudioCtx.createBufferSource();
		src.buffer = buffer;
		src.connect(outputAudioCtx.destination);
		const startAt = Math.max(outputAudioCtx.currentTime, nextPlayTime);
		src.start(startAt);
		nextPlayTime = startAt + buffer.duration;
		activeSources.push(src);
		src.onended = () => {
			activeSources = activeSources.filter((s) => s !== src);
		};
	}

	async function startLiveVoice() {
		if (liveActive || liveConnecting) return;
		error = '';
		liveConnecting = true;
		liveStatus = 'Connecting…';

		try {
			const tokenData = await apiBotLiveToken();
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					channelCount: 1,
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true
				}
			});
			micStream = stream;

			const wsUrl =
				'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained' +
				`?access_token=${encodeURIComponent(tokenData.token)}`;

			const ws = new WebSocket(wsUrl);
			liveWs = ws;

			ws.onopen = () => {
				const sys = notesStore.activeNoteId
					? `${tokenData.systemInstruction} The user currently has note ID ${notesStore.activeNoteId} open.`
					: tokenData.systemInstruction;

				ws.send(
					JSON.stringify({
						setup: {
							model: tokenData.model,
							generationConfig: {
								responseModalities: ['AUDIO']
							},
							systemInstruction: {
								parts: [{ text: sys }]
							},
							inputAudioTranscription: {},
							outputAudioTranscription: {},
							tools: [{ functionDeclarations: tokenData.functionDeclarations }]
						}
					})
				);
			};

			ws.onmessage = async (event) => {
				let raw = event.data;
				if (raw instanceof Blob) raw = await raw.text();
				let msg: any;
				try {
					msg = JSON.parse(raw);
				} catch {
					return;
				}

				if (msg.setupComplete) {
					liveConnecting = false;
					liveActive = true;
					liveStatus = 'Listening live…';
					startMicStreaming();
					pushMessage('system', 'Live Voice connected — speak anytime!');
					return;
				}

				// Handle Live API tool calls via our authenticated Worker endpoint
				if (msg.toolCall?.functionCalls?.length) {
					const responses: any[] = [];
					const performed: BotAction[] = [];
					let mutated = false;

					for (const call of msg.toolCall.functionCalls) {
						try {
							const out = await apiBotTool(call.name, call.args ?? {});
							performed.push(out.action);
							if (out.action.mutated) mutated = true;
							responses.push({
								id: call.id,
								name: call.name,
								response: { result: out.result }
							});
						} catch (toolErr) {
							responses.push({
								id: call.id,
								name: call.name,
								response: { error: toolErr instanceof Error ? toolErr.message : String(toolErr) }
							});
						}
					}

					if (performed.length) {
						pushMessage('system', performed.map((a) => `✓ ${a.summary}`).join(' • '));
					}
					if (mutated) {
						void notesStore.load(true);
						void foldersStore.load();
					}
					if (ws.readyState === WebSocket.OPEN) {
						ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
					}
				}

				const sc = msg.serverContent;
				if (!sc) return;

				if (sc.interrupted) {
					stopPlaybackQueue();
				}

				if (sc.inputTranscription?.text) {
					if (currentUserTranscriptId === null) {
						currentUserTranscriptId = pushMessage('user', sc.inputTranscription.text);
					} else {
						appendToMessage(currentUserTranscriptId, sc.inputTranscription.text);
					}
				}

				if (sc.outputTranscription?.text) {
					currentUserTranscriptId = null;
					if (currentBotTranscriptId === null) {
						currentBotTranscriptId = pushMessage('bot', sc.outputTranscription.text);
					} else {
						appendToMessage(currentBotTranscriptId, sc.outputTranscription.text);
					}
				}

				if (sc.modelTurn?.parts) {
					for (const part of sc.modelTurn.parts) {
						if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/')) {
							playPcm24kBase64(part.inlineData.data);
						}
					}
				}

				if (sc.turnComplete) {
					currentUserTranscriptId = null;
					currentBotTranscriptId = null;
				}
			};

			ws.onerror = () => {
				error = 'Live Voice connection error.';
				stopLiveVoice();
			};

			ws.onclose = () => {
				if (liveActive || liveConnecting) {
					stopLiveVoice();
				}
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			error = msg;
			if (msg.toLowerCase().includes('api key')) {
				showSettings = true;
			}
			stopLiveVoice();
		}
	}

	function startMicStreaming() {
		if (!micStream) return;
		const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
		inputAudioCtx = new AudioCtx();
		const source = inputAudioCtx.createMediaStreamSource(micStream);
		processorNode = inputAudioCtx.createScriptProcessor(4096, 1, 1);
		processorNode.onaudioprocess = (ev) => {
			if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;
			const channel = ev.inputBuffer.getChannelData(0);
			const b64 = floatTo16BitPcmBase64(channel, inputAudioCtx!.sampleRate);
			liveWs.send(
				JSON.stringify({
					realtimeInput: {
						audio: {
							mimeType: 'audio/pcm;rate=16000',
							data: b64
						}
					}
				})
			);
		};
		source.connect(processorNode);
		processorNode.connect(inputAudioCtx.destination);
	}

	function stopLiveVoice() {
		liveActive = false;
		liveConnecting = false;
		liveStatus = '';
		currentUserTranscriptId = null;
		currentBotTranscriptId = null;

		if (processorNode) {
			try {
				processorNode.disconnect();
			} catch {
				// ignore
			}
			processorNode = null;
		}
		if (micStream) {
			for (const t of micStream.getTracks()) t.stop();
			micStream = null;
		}
		if (inputAudioCtx) {
			void inputAudioCtx.close().catch(() => undefined);
			inputAudioCtx = null;
		}
		stopPlaybackQueue();
		if (outputAudioCtx) {
			void outputAudioCtx.close().catch(() => undefined);
			outputAudioCtx = null;
		}
		if (liveWs) {
			try {
				if (liveWs.readyState === WebSocket.OPEN) {
					liveWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
				}
				liveWs.close();
			} catch {
				// ignore
			}
			liveWs = null;
		}
	}

	function toggleLiveVoice() {
		if (liveActive || liveConnecting) stopLiveVoice();
		else void startLiveVoice();
	}

	onDestroy(() => {
		stopLiveVoice();
	});
</script>

<!-- Floating NoteBot Mascot Launcher -->
<button
	type="button"
	class="notebot-fab"
	class:live={liveActive}
	class:open
	onclick={toggleOpen}
	aria-label={open ? 'Close NoteBot assistant' : 'Open NoteBot AI assistant'}
	title="NoteBot AI — organize & edit notes by text or voice"
>
	<img src="/bot-avatar.png" alt="NoteBot" class="notebot-avatar" />
	{#if liveActive}
		<span class="live-dot" aria-hidden="true"></span>
	{/if}
</button>

{#if open}
	<section class="notebot-panel" aria-label="NoteBot AI Assistant">
		<header class="bot-head">
			<div class="bot-title-wrap">
				<img src="/bot-avatar.png" alt="" class="bot-head-avatar" />
				<div>
					<h3>NoteBot</h3>
					<span class="bot-sub">
						{#if liveActive}
							● {liveStatus}
						{:else if liveConnecting}
							Connecting live…
						{:else}
							Gemini 4 • Text & Live Voice
						{/if}
					</span>
				</div>
			</div>
			<div class="bot-head-actions">
				<button
					type="button"
					class="bot-live-btn"
					class:active={liveActive || liveConnecting}
					onclick={toggleLiveVoice}
					title={liveActive ? 'Stop Live Voice' : 'Start Gemini Live Voice'}
				>
					{liveActive ? '■ Stop' : liveConnecting ? '…' : '🎙 Live'}
				</button>
				<button
					type="button"
					class="bot-icon-btn"
					onclick={() => (showSettings = !showSettings)}
					aria-label="Gemini API key settings"
					title="Gemini API key settings"
				>
					⚙
				</button>
				<button
					type="button"
					class="bot-icon-btn"
					onclick={() => (open = false)}
					aria-label="Close NoteBot"
				>
					✕
				</button>
			</div>
		</header>

		{#if showSettings}
			<form class="bot-settings" onsubmit={saveKey}>
				<label class="bot-set-label" for="gemini-key-input">
					Free Gemini API Key ({hasServerKey ? 'Server key active — optional override' : 'Get free key at aistudio.google.com'})
				</label>
				<div class="bot-set-row">
					<input
						id="gemini-key-input"
						type="password"
						class="bot-set-input"
						placeholder="AIza..."
						bind:value={apiKeyInput}
					/>
					<button type="submit" class="bot-set-save">Save</button>
				</div>
			</form>
		{/if}

		<div class="bot-feed" bind:this={feedEl}>
			{#each messages as m (m.id)}
				<div class="bot-msg {m.role}">
					<div class="bot-bubble">{m.text}</div>
					{#if m.actions && m.actions.length > 0}
						<div class="bot-actions-list">
							{#each m.actions as act}
								<span class="bot-action-pill">✓ {act.summary}</span>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
			{#if busy}
				<div class="bot-msg bot">
					<div class="bot-bubble thinking">Working on your notes…</div>
				</div>
			{/if}
		</div>

		{#if error}
			<p class="bot-error">{error}</p>
		{/if}

		<div class="bot-chips">
			{#each QUICK_PROMPTS as qp}
				<button type="button" class="bot-chip" disabled={busy} onclick={() => sendText(qp)}>
					{qp}
				</button>
			{/each}
		</div>

		<form
			class="bot-input-row"
			onsubmit={(e) => {
				e.preventDefault();
				void sendText();
			}}
		>
			<input
				class="bot-input"
				type="text"
				placeholder={liveActive ? 'Speak or type a message…' : 'Ask NoteBot to organize or edit…'}
				bind:value={input}
				disabled={busy}
			/>
			<button type="submit" class="bot-send" disabled={busy || !input.trim()}>Send</button>
		</form>
	</section>
{/if}

<style>
	.notebot-fab {
		position: fixed;
		right: 20px;
		bottom: 20px;
		z-index: 260;
		width: 54px;
		height: 54px;
		border-radius: 50%;
		padding: 0;
		border: 2px solid rgba(227, 168, 63, 0.7);
		background: #17110b;
		box-shadow:
			0 8px 24px rgba(0, 0, 0, 0.6),
			0 0 16px rgba(227, 168, 63, 0.25);
		overflow: hidden;
		transition:
			transform 0.16s ease,
			box-shadow 0.16s ease;
	}

	.notebot-fab:hover {
		transform: scale(1.06);
		box-shadow:
			0 10px 28px rgba(0, 0, 0, 0.7),
			0 0 22px rgba(227, 168, 63, 0.45);
	}

	.notebot-fab.live {
		border-color: #34c759;
		box-shadow: 0 0 0 4px rgba(52, 199, 89, 0.28), 0 8px 24px rgba(0, 0, 0, 0.65);
		animation: live-pulse 1.6s ease-in-out infinite;
	}

	.notebot-avatar {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.live-dot {
		position: absolute;
		top: 3px;
		right: 3px;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: #34c759;
		border: 2px solid #17110b;
	}

	.notebot-panel {
		position: fixed;
		right: 20px;
		bottom: 84px;
		z-index: 270;
		width: min(370px, calc(100vw - 24px));
		max-height: min(520px, calc(100dvh - 110px));
		display: flex;
		flex-direction: column;
		border-radius: 16px;
		background: rgba(24, 18, 12, 0.96);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		border: 1px solid rgba(227, 168, 63, 0.4);
		box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
		overflow: hidden;
	}

	.bot-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border-subtle);
		background: rgba(34, 25, 16, 0.8);
	}

	.bot-title-wrap {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
	}

	.bot-head-avatar {
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 1px solid rgba(227, 168, 63, 0.5);
		object-fit: cover;
		flex-shrink: 0;
	}

	.bot-head h3 {
		margin: 0;
		font-size: 0.92rem;
		color: var(--text-primary);
		line-height: 1.15;
	}

	.bot-sub {
		font-size: 0.68rem;
		color: var(--text-secondary);
	}

	.bot-head-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-shrink: 0;
	}

	.bot-live-btn {
		padding: 5px 10px;
		border-radius: 999px;
		font-size: 0.74rem;
		font-weight: 700;
		color: var(--accent-gold);
		background: rgba(227, 168, 63, 0.14);
		border: 1px solid rgba(227, 168, 63, 0.45);
	}

	.bot-live-btn.active {
		color: #ffffff;
		background: #d93848;
		border-color: #ff6b7a;
	}

	.bot-icon-btn {
		width: 28px;
		height: 28px;
		border-radius: 8px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--text-secondary);
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		font-size: 0.85rem;
	}

	.bot-icon-btn:hover {
		color: var(--accent-gold);
		border-color: var(--accent-gold);
	}

	.bot-settings {
		padding: 10px 12px;
		background: rgba(227, 168, 63, 0.08);
		border-bottom: 1px solid rgba(227, 168, 63, 0.25);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.bot-set-label {
		font-size: 0.7rem;
		color: var(--text-secondary);
	}

	.bot-set-row {
		display: flex;
		gap: 6px;
	}

	.bot-set-input {
		flex: 1;
		min-width: 0;
		height: 32px;
		padding: 0 9px;
		border-radius: 8px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.78rem;
	}

	.bot-set-save {
		height: 32px;
		padding: 0 12px;
		border-radius: 8px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.76rem;
	}

	.bot-feed {
		flex: 1;
		min-height: 160px;
		overflow-y: auto;
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 9px;
	}

	.bot-msg {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-width: 90%;
	}

	.bot-msg.user {
		align-self: flex-end;
	}

	.bot-msg.bot {
		align-self: flex-start;
	}

	.bot-msg.system {
		align-self: center;
		max-width: 100%;
	}

	.bot-bubble {
		padding: 8px 11px;
		border-radius: 12px;
		font-size: 0.82rem;
		line-height: 1.45;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.bot-msg.user .bot-bubble {
		background: rgba(227, 168, 63, 0.2);
		border: 1px solid rgba(227, 168, 63, 0.4);
		color: var(--text-primary);
	}

	.bot-msg.bot .bot-bubble {
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
	}

	.bot-msg.system .bot-bubble {
		font-size: 0.72rem;
		color: #a8e6b6;
		background: rgba(52, 199, 89, 0.1);
		border: 1px solid rgba(52, 199, 89, 0.3);
		padding: 4px 10px;
	}

	.bot-bubble.thinking {
		opacity: 0.75;
		font-style: italic;
	}

	.bot-actions-list {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.bot-action-pill {
		font-size: 0.68rem;
		font-weight: 600;
		color: var(--accent-gold);
		background: rgba(227, 168, 63, 0.12);
		border: 1px solid rgba(227, 168, 63, 0.32);
		border-radius: 999px;
		padding: 2px 8px;
	}

	.bot-error {
		margin: 0 12px 6px;
		padding: 6px 9px;
		border-radius: 8px;
		font-size: 0.74rem;
		color: #ffb3b3;
		background: rgba(255, 92, 119, 0.14);
		border: 1px solid rgba(255, 92, 119, 0.4);
	}

	.bot-chips {
		display: flex;
		gap: 5px;
		padding: 0 10px 8px;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.bot-chips::-webkit-scrollbar {
		display: none;
	}

	.bot-chip {
		flex-shrink: 0;
		font-size: 0.7rem;
		padding: 4px 9px;
		border-radius: 999px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
	}

	.bot-chip:hover {
		color: var(--accent-gold);
		border-color: var(--accent-gold);
	}

	.bot-input-row {
		display: flex;
		gap: 6px;
		padding: 8px 10px 10px;
		border-top: 1px solid var(--border-subtle);
		background: rgba(20, 15, 10, 0.9);
	}

	.bot-input {
		flex: 1;
		min-width: 0;
		height: 36px;
		padding: 0 11px;
		border-radius: 10px;
		background: var(--bg-card);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.84rem;
	}

	.bot-input:focus {
		outline: none;
		border-color: var(--accent-gold);
	}

	.bot-send {
		height: 36px;
		padding: 0 14px;
		border-radius: 10px;
		background: var(--accent-gold);
		color: #241a10;
		font-weight: 700;
		font-size: 0.82rem;
	}

	.bot-send:disabled {
		opacity: 0.5;
	}

	@keyframes live-pulse {
		0%,
		100% {
			box-shadow: 0 0 0 3px rgba(52, 199, 89, 0.25), 0 8px 24px rgba(0, 0, 0, 0.65);
		}
		50% {
			box-shadow: 0 0 0 8px rgba(52, 199, 89, 0.1), 0 8px 24px rgba(0, 0, 0, 0.65);
		}
	}

	@media (max-width: 768px) {
		.notebot-fab {
			right: auto;
			left: 12px;
			bottom: calc(66px + env(safe-area-inset-bottom, 0px));
			width: 48px;
			height: 48px;
		}

		.notebot-panel {
			left: 10px;
			right: 10px;
			width: auto;
			bottom: calc(122px + env(safe-area-inset-bottom, 0px));
			max-height: calc(100dvh - 180px);
		}
	}
</style>
