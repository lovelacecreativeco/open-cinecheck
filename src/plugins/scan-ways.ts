// The Svelte half of each plugin's way to scan (`Plugin.scanWay`): drawn beside "Use camera" on every scan box, and
// fetched only where the plugin is installed. It hands each thing it reads to `onscan`, as if it had been typed.
import type { Component } from 'svelte';

export type ScanWay = Component<{ label: string; onscan: (raw: string) => void }>;
export const SCAN_WAYS: Record<string, () => Promise<{ default: ScanWay }>> = {
	tags: () => import('./tags/TapTags.svelte')
};
