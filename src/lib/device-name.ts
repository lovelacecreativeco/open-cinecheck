// What to call a browser in a list of devices, from the line it sends about itself.
const BROWSERS: Array<[RegExp, string]> = [
	[/\bEdgA?\/|\bEdgiOS\//, 'Edge'], [/\bOPR\/|\bOPiOS\//, 'Opera'], [/\bSamsungBrowser\//, 'Samsung Internet'], [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
	[/\bChrome\/|\bCriOS\//, 'Chrome'], [/\bSafari\//, 'Safari']
];
const SYSTEMS: Array<[RegExp, string]> = [
	[/\biPhone\b/, 'an iPhone'], [/\biPad\b/, 'an iPad'], [/\bAndroid\b/, 'Android'], [/\bCrOS\b/, 'a Chromebook'], [/\bWindows\b/, 'Windows'],
	[/\bMacintosh\b|\bMac OS X\b/, 'a Mac'], [/\bLinux\b/, 'Linux']
];
/** "Chrome on Windows", "Safari on an iPhone"; empty when the line says nothing known. No version, and nothing else of the line. */
export function deviceName(agent: string | null | undefined): string {
	const line = (agent ?? '').slice(0, 500), of = (list: Array<[RegExp, string]>) => list.find(([r]) => r.test(line))?.[1] ?? '';
	const browser = of(BROWSERS), system = of(SYSTEMS);
	return browser && system ? `${browser} on ${system}` : browser || (system ? `A browser on ${system}` : '');
}
