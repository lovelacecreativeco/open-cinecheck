// The first page of a PDF as a picture, for scripts/capture-docs-screenshots.ts: the browser that takes the other
// pictures can't show a PDF. Drawn by what this computer has: pdftoppm (Poppler, on most Linux and with Homebrew) or, on
// Windows, the drawer that comes with it.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Windows.Data.Pdf, called from the PowerShell that every Windows has. */
const WINDOWS = `param([string]$In, [string]$Out, [int]$Width)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$all = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$answers = ($all | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$acts = ($all | Where-Object { !$_.IsGenericMethod })[0]
function Wait-For($what, $kind) { $t = $answers.MakeGenericMethod($kind).Invoke($null, @($what)); $t.Wait(); $t.Result }
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
$file = Wait-For ([Windows.Storage.StorageFile]::GetFileFromPathAsync($In)) ([Windows.Storage.StorageFile])
$pdf = Wait-For ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$how = New-Object Windows.Data.Pdf.PdfPageRenderOptions
$how.DestinationWidth = $Width
$made = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$acts.Invoke($null, @($pdf.GetPage(0).RenderToStreamAsync($made, $how))).Wait()
$from = [System.IO.WindowsRuntimeStreamExtensions]::AsStream($made)
$to = [IO.File]::Create($Out)
$from.Position = 0
$from.CopyTo($to)
$to.Close()
`;

/** The first page as a PNG this many pixels wide. Throws when this computer has nothing to draw it with. */
export async function drawPdf(pdf: Uint8Array, width: number): Promise<Buffer> {
	const dir = mkdtempSync(join(tmpdir(), 'cinecheck-pdf-'));
	const from = join(dir, 'paper.pdf'), to = join(dir, 'paper.png');
	try {
		writeFileSync(from, pdf);
		const poppler = await run('pdftoppm', ['-png', '-f', '1', '-singlefile', '-scale-to-x', String(width), '-scale-to-y', '-1', from, join(dir, 'paper')]).then(() => true, () => false);
		if (!poppler) {
			if (process.platform !== 'win32') throw new Error('Drawing a PDF needs pdftoppm: install poppler-utils (Linux) or poppler (Homebrew).');
			const script = join(dir, 'draw.ps1');
			writeFileSync(script, WINDOWS);
			await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-In', from, '-Out', to, '-Width', String(width)]);
		}
		return readFileSync(to);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
