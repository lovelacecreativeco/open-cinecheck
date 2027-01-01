// `npm run ci:local`: the checks of .github/workflows/test.yml on this computer, in Docker, the way GitHub's machines
// run them (Node 22, Postgres 16, Chromium, Linux line endings). It tests the files as they are now, committed or not
// (what .gitignore leaves out stays out), so you can check before you push. Needs Docker running.
// The steps are in scripts/ci-local.sh, the machine in scripts/ci-local.Dockerfile.
// `npm run ci:local -- Postgres Browser` runs only the steps with one of those words in their name. Two runs at once (two
// checkouts, or two halves) each need a name and processor cores of their own: CI_LOCAL_NAME and CI_LOCAL_CPUS (`4-7`).
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const NAME = process.env.CI_LOCAL_NAME || 'open-cinecheck-ci';
const PG = `${NAME}-pg`;
const RUN = `${NAME}-run`;
// GitHub's ubuntu-latest: 4 cores and 16 GB, shared with Postgres. More cores start more test workers than one
// Postgres serves in time, so tests time out that pass on GitHub.
const MACHINE = ['--cpuset-cpus', process.env.CI_LOCAL_CPUS || `0-${Math.min(4, availableParallelism()) - 1}`, '--memory', '16g'];
const tmp = mkdtempSync(join(tmpdir(), `${NAME}-`));

function fail(message) {
	console.error(`\n${message}`);
	cleanUp();
	process.exit(1);
}

function must(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
	if (r.status !== 0) fail(`${cmd} ${args.join(' ')} failed:\n${r.error?.message ?? r.stderr ?? r.stdout}`);
	return r.stdout.trim();
}

const quiet = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' });

const finished = (child) => new Promise((done) => child.on('close', (code) => done(code ?? 1)));

let cleaned = false;
function cleanUp() {
	if (cleaned) return;
	cleaned = true;
	quiet('docker', ['rm', '-f', RUN, PG]);
	quiet('docker', ['network', 'rm', NAME]);
	rmSync(tmp, { recursive: true, force: true });
}
process.on('SIGINT', () => fail('Stopped.'));

/** git on the PATH, else GIT, else GitHub Desktop's own copy on Windows. */
function findGit() {
	if (process.env.GIT) return process.env.GIT;
	if (quiet('git', ['--version']).status === 0) return 'git';
	const desktop = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'GitHubDesktop');
	if (desktop && existsSync(desktop)) {
		const apps = readdirSync(desktop).filter((d) => d.startsWith('app-')).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
		for (const app of apps) {
			const g = join(desktop, app, 'resources', 'app', 'git', 'cmd', 'git.exe');
			if (existsSync(g)) return g;
		}
	}
	fail('No git found: put git on your PATH, or set GIT to where it is.');
}

if (quiet('docker', ['info']).status !== 0) fail('Docker isn’t running: start Docker Desktop (or the Docker service), then run this again.');
// Its containers go by name, so a second run would take away the first one's. A run that is going is left alone.
const going = (name) => quiet('docker', ['inspect', '-f', '{{.State.Running}}', name]).stdout?.trim() === 'true';
if (going(RUN) || going(PG)) {
	cleaned = true;
	rmSync(tmp, { recursive: true, force: true });
	console.error(`\nA run named ${NAME} is going already. Wait for it, or give this one a name and cores of its own: CI_LOCAL_NAME=second CI_LOCAL_CPUS=4-7. If nothing is running, remove what it left: docker rm -f ${RUN} ${PG}`);
	process.exit(1);
}

// The working tree as a git tree, through a copy of the index so yours is left alone; line endings as committed.
const git = findGit();
const index = join(tmp, 'index');
const real = must(git, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
if (existsSync(real)) copyFileSync(real, index);
const withIndex = { env: { ...process.env, GIT_INDEX_FILE: index } };
must(git, ['add', '-A'], withIndex);
const tree = must(git, ['write-tree'], withIndex);

// Postgres starts while the image builds.
console.log('Starting Postgres 16…');
quiet('docker', ['rm', '-f', RUN, PG]);
if (quiet('docker', ['network', 'inspect', NAME]).status !== 0) must('docker', ['network', 'create', NAME]);
// Its data in memory, never waiting on the disk: a throwaway database, and Docker's disk on Windows and macOS is slow
// enough that Postgres tests time out which pass on GitHub.
// Docker gives a container 64 MB of shared memory, and Postgres ends queries it can't share work for with less.
must('docker', ['run', '-d', '--name', PG, '--network', NAME, ...MACHINE, '--shm-size', '1g', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_PASSWORD=ci', 'postgres:16', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off']);

console.log('Building the test machine (slow the first time, and after package-lock.json changes)…');
const archive = spawn(git, ['-c', 'core.autocrlf=false', 'archive', '--format=tar', tree], { stdio: ['ignore', 'pipe', 'inherit'] });
const build = spawn('docker', ['build', '-f', 'scripts/ci-local.Dockerfile', '-t', NAME, '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
archive.stdout.pipe(build.stdin);
const [archived, built] = await Promise.all([finished(archive), finished(build)]);
if (archived !== 0 || built !== 0) fail('Building the test machine failed (see above).');

for (let i = 0; quiet('docker', ['exec', PG, 'pg_isready', '-U', 'postgres']).status !== 0; i++) {
	if (i === 60) fail('Postgres didn’t start within a minute.');
	await new Promise((r) => setTimeout(r, 1000));
}

// The docs are a repository of their own: when it is beside this one (or where DOCS_DIR says), the tests that hold its pages to the code run too.
const docs = resolve(process.env.DOCS_DIR || '../open-cinecheck-docs');
const site = existsSync(join(docs, 'docs')) ? ['-v', `${join(docs, 'docs')}:/docs-site/docs:ro`, '-e', 'DOCS_DIR=/docs-site'] : [];
if (!site.length) console.log('The docs’ repository isn’t beside this one, so the checks of its pages are skipped.');

// The tests' own SQLite files in memory as well, for the same reason as Postgres's.
const run = spawn('docker', ['run', '--rm', '--name', RUN, '--network', NAME, ...MACHINE, '--tmpfs', '/tmp:exec,size=8g', '--shm-size', '1g', ...site, '-e', 'CI=true', '-e', `CI_ONLY=${process.argv.slice(2).join('|')}`, '-e', `PG_URL=postgres://postgres:ci@${PG}:5432/postgres`, NAME, 'bash', 'scripts/ci-local.sh'], { stdio: 'inherit' });
const code = await finished(run);
cleanUp();
process.exit(code);
