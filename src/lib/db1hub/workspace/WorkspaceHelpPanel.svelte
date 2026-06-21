<!--
FILE: src/lib/db1hub/workspace/WorkspaceHelpPanel.svelte
PURPOSE: P2 Help tab — content loaded from /help-{driver}.v1.json (edit those files to update, no rebuild needed).
		 User custom links stored in localStorage under db1_help_custom_links_{driver}.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace help panel"
	import { safeInvoke } from '../system/ipc';
	import { db1hub } from '$lib/settings/registry';

	// CRITICAL for next agent: driver prop selects content file; add help-{driver}.v1.json entries here when new drivers get Help content
	const { driver = 'sqlite' }: { driver?: string } = $props();

	// 🔍 SEARCH: "help panel content url" — add help-{driver}.v1.json to /static to support new drivers
	const DRIVER_CONTENT: Record<string, string> = {
		sqlite: '/help-sqlite.v1.json',
		mssql: '/help-mssql.v1.json',
	};
	const DRIVER_LABELS: Record<string, string> = {
		sqlite: 'SQLite',
		mssql: 'SQL Server',
	};
	const DRIVER_LABEL = $derived(DRIVER_LABELS[driver] ?? driver.toUpperCase());
	const CONTENT_URL = $derived(DRIVER_CONTENT[driver] ?? null);

	// ── fetched content ───────────────────────────────────────────────────────
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	let content  = $state<any>(null);
	let loadErr  = $state('');

	// ── custom links ──────────────────────────────────────────────────────────
	// CRITICAL for next agent: persisted to localStorage; never rendered with {@html}
	interface CustomLink { id: string; label: string; url: string; desc: string; }
	let customLinks = $state<CustomLink[]>([]);

	// ── add-link form ─────────────────────────────────────────────────────────
	let fLabel   = $state('');
	let fUrl     = $state('https://');
	let fDesc    = $state('');
	let fErr     = $state('');
	let showForm = $state(false);

	// ── lifecycle ─────────────────────────────────────────────────────────────
	$effect(() => {
		content  = null;
		loadErr  = '';
		customLinks = [];
		// Load custom links for this driver
		const currentDriver = driver;
		void db1hub.loadSettings().then((file) => {
			const map = (file.helpCustomLinks as Record<string, CustomLink[]>) ?? {};
			if (driver !== currentDriver) return;
			customLinks = map[currentDriver] ?? [];
		}).catch(() => { customLinks = []; });
		// Load content file (null = no help file for this driver)
		if (!CONTENT_URL) {
			loadErr = `No help content available for driver "${driver}" yet.`;
			return;
		}
		fetch(CONTENT_URL)
			.then(r => r.ok ? r.json() : Promise.reject(r.status))
			.then(d  => { content = d; })
			.catch(e => { loadErr = `Failed to load help content (${e})`; });
	});

	function saveLinks() {
		const currentDriver = driver;
		void db1hub.loadSettings().then((file) => {
			const map = (file.helpCustomLinks as Record<string, CustomLink[]>) ?? {};
			void db1hub.saveSettings({ helpCustomLinks: { ...map, [currentDriver]: customLinks } });
		}).catch(() => { /* ignore */ });
	}

	function addLink() {
		fErr = '';
		const label = fLabel.trim();
		const url   = fUrl.trim();
		const desc  = fDesc.trim();
		if (!label)                      { fErr = 'Label is required.';           return; }
		if (!url.startsWith('https://')) { fErr = 'URL must start with https://'; return; }
		if (url.length < 12)             { fErr = 'Enter a valid URL.';           return; }
		customLinks = [...customLinks, { id: crypto.randomUUID(), label: label.slice(0,100), url, desc: desc.slice(0,256) }];
		saveLinks();
		fLabel = ''; fUrl = 'https://'; fDesc = ''; showForm = false;
	}

	function removeLink(id: string) {
		customLinks = customLinks.filter(l => l.id !== id);
		saveLinks();
	}

	async function openLink(url: string) {
		await safeInvoke<void>('open_url', { url }, () => {});
	}

	// 🔍 SEARCH: "rt inline code render"
	// CRITICAL: only used with static app content from help-*.v1.json — never with user input.
	function rt(text: string): string {
		return text.replace(/`([^`]+)`/g, '<code>$1</code>');
	}
</script>

<div class="flex flex-col h-full overflow-y-auto bg-base-100 text-sm leading-relaxed">
	<div class="max-w-3xl mx-auto w-full px-6 py-6 space-y-8">

		{#if loadErr}
			<p class="text-error text-xs">{loadErr}</p>
		{:else if !content}
			<p class="text-base-content/40 text-xs animate-pulse">Loading…</p>
		{:else}
			<!-- Header -->
			<div>
				<h1 class="text-xl font-bold mb-1">{content.header.title}</h1>
				<p class="text-base-content/60 text-xs">{content.header.subtitle}</p>
			</div>

			<!-- Dynamic sections from help-sqlite.v1.json -->
			{#each content.sections as section (section.id)}
				<section>
					<h2 class="text-base font-semibold mb-3 flex items-center gap-1.5">
						<span>{section.icon}</span> {section.title}
					</h2>

					{#if section.type === 'links'}
						<!-- 🔍 SEARCH: "help section links" -->
						<ul class="space-y-1.5 text-xs">
							{#each section.items as link}
								<li class="flex items-center gap-1.5">
									<span class="opacity-30">›</span>
									<button class="text-primary hover:underline text-left" onclick={() => openLink(link.url)}>
										{link.label}{#if !section.show_url} ↗{/if}
									</button>
									{#if section.show_url}
										<span class="opacity-30 font-mono text-[10px] truncate max-w-xs">{link.url}</span>
									{/if}
								</li>
							{/each}
						</ul>

					{:else if section.type === 'links_desc'}
						<ul class="space-y-2 text-xs">
							{#each section.items as link}
								<li class="flex flex-col gap-0.5">
									<button class="text-primary hover:underline text-left font-medium" onclick={() => openLink(link.url)}>{link.label} ↗</button>
									{#if link.desc}<span class="text-base-content/50">{link.desc}</span>{/if}
								</li>
							{/each}
						</ul>

					{:else if section.type === 'prose'}
						{#each section.paragraphs as para}
							<p class="text-xs text-base-content/70 mb-2">{@html rt(para)}</p>
						{/each}
						{#if section.label}
							<p class="text-xs font-medium mb-1">{section.label}</p>
						{/if}
						{#if section.bullets}
							<ul class="text-xs text-base-content/70 space-y-0.5 list-disc list-inside">
								{#each section.bullets as b}<li>{@html rt(b)}</li>{/each}
							</ul>
						{/if}
						{#if section.note}
							<p class="text-xs text-base-content/50 mt-2 italic">{@html rt(section.note)}</p>
						{/if}

					{:else if section.type === 'concepts'}
						<div class="space-y-4">
							{#each section.items as c}
								<div>
									<h3 class="text-xs font-semibold mb-1">{@html rt(c.title)}</h3>
									{#if c.text}<p class="text-xs text-base-content/70 mb-1.5">{@html rt(c.text)}</p>{/if}
									{#if c.code}<pre class="bg-base-200 rounded p-2 text-xs font-mono overflow-x-auto">{c.code}</pre>{/if}
									{#if c.bullets}
										<ul class="text-xs text-base-content/70 space-y-0.5 list-disc list-inside">
											{#each c.bullets as b}<li>{@html rt(b)}</li>{/each}
										</ul>
									{/if}
									{#if c.note || c.link}
										<p class="text-[11px] text-base-content/50 mt-1">
											{#if c.note}{@html rt(c.note)}{/if}
											{#if c.link}
												<button class="text-primary hover:underline ml-1" onclick={() => openLink(c.link.url)}>📖 {c.link.label}</button>
											{/if}
										</p>
									{/if}
								</div>
							{/each}
						</div>

					{:else if section.type === 'keywords'}
						<p class="text-xs text-base-content/60 mb-2">{@html rt(section.intro)}</p>
						<pre class="bg-base-200 rounded p-3 text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap">{section.block}</pre>
						<p class="text-[11px] text-base-content/50 mt-1.5">
							<button class="text-primary hover:underline" onclick={() => openLink(section.link.url)}>📖 {section.link.label}</button>
						</p>

					{:else if section.type === 'rules'}
						<ul class="text-xs text-base-content/70 space-y-0.5 list-disc list-inside mb-3">
							{#each section.bullets as b}<li>{@html rt(b)}</li>{/each}
						</ul>
						{#if section.code}<pre class="bg-base-200 rounded p-2 text-xs font-mono overflow-x-auto">{section.code}</pre>{/if}

					{:else if section.type === 'table'}
						<div class="overflow-x-auto">
							<table class="table table-xs w-full text-xs">
								<thead>
									<tr class="bg-base-200">
										{#each section.columns as col}<th>{col}</th>{/each}
									</tr>
								</thead>
								<tbody>
									{#each section.rows as row}
										<tr>{#each row as cell}<td>{@html rt(cell)}</td>{/each}</tr>
									{/each}
								</tbody>
							</table>
						</div>

					{:else if section.type === 'tips'}
						<ul class="text-xs text-base-content/70 space-y-1 list-disc list-inside">
							{#each section.items as t}<li>{@html rt(t)}</li>{/each}
						</ul>
					{/if}

				</section>
			{/each}
		{/if}

		<!-- 🔍 SEARCH: "help custom links" — user-defined links, stored in localStorage -->
		<section>
			<h2 class="text-base font-semibold mb-3 flex items-center justify-between gap-1.5">
				<span class="flex items-center gap-1.5"><span>🔗</span> My Custom Links</span>
				<button
					class="btn btn-xs btn-ghost"
					onclick={() => { showForm = !showForm; fErr = ''; }}
				>{showForm ? 'Cancel' : '+ Add Link'}</button>
			</h2>

			{#if showForm}
				<div class="bg-base-200 rounded p-3 mb-3 space-y-2 text-xs">
					<div class="flex flex-col gap-1">
						<label class="font-medium" for="cl-label">Label</label>
						<!-- 🔍 SEARCH: "help custom link placeholder" — keep custom-link example driver-aware so MSSQL Help does not show SQLite text -->
						<!-- CRITICAL for next agent: this placeholder is shared by all Help drivers and should never hardcode one engine name again. -->
						<input id="cl-label" class="input input-xs input-bordered w-full" placeholder={`e.g. My ${DRIVER_LABEL} Cheatsheet`} bind:value={fLabel} maxlength="100" />
					</div>
					<div class="flex flex-col gap-1">
						<label class="font-medium" for="cl-url">URL <span class="text-base-content/40">(https:// only)</span></label>
						<input id="cl-url" class="input input-xs input-bordered w-full" placeholder="https://..." bind:value={fUrl} />
					</div>
					<div class="flex flex-col gap-1">
						<label class="font-medium" for="cl-desc">Description <span class="text-base-content/40">({fDesc.length}/256)</span></label>
						<input id="cl-desc" class="input input-xs input-bordered w-full" placeholder="Optional short description" bind:value={fDesc} maxlength="256" />
					</div>
					{#if fErr}<p class="text-error text-[11px]">{fErr}</p>{/if}
					<button class="btn btn-xs btn-primary" onclick={addLink}>Save Link</button>
				</div>
			{/if}

			{#if customLinks.length === 0 && !showForm}
				<p class="text-xs text-base-content/40 italic">No custom links yet. Click "+ Add Link" to save your own references.</p>
			{:else}
				<ul class="space-y-2 text-xs">
					{#each customLinks as link (link.id)}
						<li class="flex items-start gap-2">
							<div class="flex flex-col gap-0.5 flex-1 min-w-0">
								<button class="text-primary hover:underline text-left font-medium truncate" onclick={() => openLink(link.url)}>{link.label} ↗</button>
								{#if link.desc}<span class="text-base-content/50 break-words">{link.desc}</span>{/if}
								<span class="text-[10px] text-base-content/30 font-mono truncate">{link.url}</span>
							</div>
							<button
								class="btn btn-xs btn-ghost text-error opacity-50 hover:opacity-100 shrink-0"
								onclick={() => removeLink(link.id)}
								aria-label="Remove link"
							>✕</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if content}
			<p class="text-[11px] text-base-content/40 pb-4">{content.header.footer}</p>
		{/if}

	</div>
</div>

