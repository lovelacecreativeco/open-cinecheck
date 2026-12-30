<!-- @component
Emails that went, or are waiting to go: what each said it was about, when, who to and what became of it. Never the
words of one. On a booking's and a person's page; Settings → Email has the same list with a button beside each.

| Prop | Type | Default | What it is |
| --- | --- | --- | --- |
| `emails` | `Sent[]` | required | The emails, newest first, from `emailsAbout` or `recentEmail`. |
| `to` | `boolean` | `true` | Say who each went to. Off where everything went to one person. |
| `after` | `Snippet<[Sent]>` | none | Drawn after each: a button, say. |
| `more` | `More` | none | With a `ShowMore` below: how much of the list this is, so a press lands on the first new one. |

```svelte
<SentEmails emails={data.emails} />
```
-->
<script lang="ts" module>
	/** One email, as the log has it. */
	export type Sent = { id: number; at: string; to_email: string; subject: string; status: string; came_back?: string; error: string; tries: number; next_at: string | null };
</script>

<script lang="ts" generics="T extends Sent">
	import type { Snippet } from 'svelte';
	import StatusBadge from './ui/StatusBadge.svelte';
	import { whenText } from '$lib/format';
	import { moreId, type More } from '$lib/more';
	let { emails, to = true, after, more }: { emails: T[]; to?: boolean; after?: Snippet<[T]>; more?: More } = $props();
	const SAYS: Record<string, { tone: 'ok' | 'warn' | 'danger' | 'neutral'; says: string }> = {
		sent: { tone: 'ok', says: 'Sent' }, waiting: { tone: 'warn', says: 'Waiting' }, unsure: { tone: 'warn', says: 'May have gone' },
		stopped: { tone: 'neutral', says: 'Stopped' }, failed: { tone: 'danger', says: 'Not sent' },
		bounced: { tone: 'danger', says: 'Came back' }, spam: { tone: 'danger', says: 'Marked as spam' }
	};
	const said = (e: Sent) => SAYS[e.came_back || e.status] ?? SAYS.failed;
</script>

<ul class="plain sent">
	{#each emails as e, i (e.id)}
		<li id={moreId(i, more)}>
			<StatusBadge tone={said(e).tone}>{said(e).says}</StatusBadge>
			<span class="line">{whenText(e.at)}{to ? ` • ${e.to_email}` : ''} • {e.subject}{#if e.error}{' '}<span class="muted">({e.error})</span>{/if}{#if e.next_at && Number(e.tries)}{' '}<span class="muted">Tried {e.tries} {Number(e.tries) === 1 ? 'time' : 'times'}, next {whenText(e.next_at)}.</span>{/if}</span>
			{@render after?.(e)}
		</li>
	{/each}
</ul>

<style>
	.sent { list-style: none; margin: 0; padding: 0; }
	.sent li { display: flex; gap: var(--space-3); align-items: baseline; padding: var(--space-2) 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
	.sent li:last-child { border-bottom: 0; }
	.sent .line { flex: 1; min-width: 0; }
	.sent li > :global(form) { flex: none; }
	@media (max-width: 40rem) { .sent li { flex-wrap: wrap; } .sent .line { flex-basis: 100%; order: 1; } }
</style>
