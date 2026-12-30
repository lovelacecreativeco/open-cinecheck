import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// `npm run ci:local` is only worth trusting while it runs what GitHub runs.
const workflow = readFileSync('.github/workflows/test.yml', 'utf8');
const steps = readFileSync('scripts/ci-local.sh', 'utf8');
const dockerfile = readFileSync('scripts/ci-local.Dockerfile', 'utf8');
const setUp = (cmd: string) => cmd === 'npm ci' || cmd.startsWith('npx playwright install');

describe('the local CI', () => {
	it('runs every step of the workflow, with its name', () => {
		const runs = [...workflow.matchAll(/^\s*-?\s*run:\s*(.+)$/gm)].map((m) => m[1].trim()).filter((c) => !setUp(c));
		const names = [...workflow.matchAll(/^\s*- name:\s*(.+)$/gm)].map((m) => m[1].trim());
		expect(runs.length).toBeGreaterThan(0);
		for (const cmd of runs) expect(steps, cmd).toContain(` ${cmd}\n`);
		for (const name of names) expect(steps, name).toContain(`step "${name}"`);
		// Postgres steps get the Postgres address, as the workflow's env gives TEST_PG.
		expect(steps.match(/TEST_PG="\$PG"/g)?.length).toBe(workflow.match(/TEST_PG:/g)?.length);
	});

	it('sets up the machine the way the workflow does', () => {
		const node = workflow.match(/node-version:\s*(\d+)/)?.[1];
		const postgres = workflow.match(/image:\s*postgres:(\d+)/)?.[1];
		expect(dockerfile).toContain(`FROM node:${node}-`);
		expect(readFileSync('scripts/ci-local.mjs', 'utf8')).toContain(`'postgres:${postgres}'`);
		for (const cmd of [...workflow.matchAll(/^\s*- run:\s*(.+)$/gm)].map((m) => m[1].trim()).filter(setUp))
			expect(dockerfile, cmd).toContain(`RUN ${cmd}\n`);
	});
});
