// Bold and italic inside an agreement's text: **bold** and *italic*, as text runs (pure). Nothing becomes HTML:
// pages draw each run as <strong>, <em> or plain text, so a stray < or & stays a character.
export type Run = { text: string; b?: boolean; i?: boolean };

export function runs(line: string): Run[] {
	const out: Run[] = [];
	const re = /\*\*(.+?)\*\*|\*(.+?)\*/g;
	let last = 0;
	for (let m = re.exec(line); m; m = re.exec(line)) {
		if (m.index > last) out.push({ text: line.slice(last, m.index) });
		if (m[1] !== undefined) out.push(...runs(m[1]).map((r) => ({ ...r, b: true })));
		else out.push(...runs(m[2]).map((r) => ({ ...r, i: true })));
		last = re.lastIndex;
	}
	if (last < line.length) out.push({ text: line.slice(last) });
	return out.filter((r) => r.text);
}

/** Runs back to text with ** and *. */
export function unruns(rs: Run[]): string {
	return rs.map((r) => (r.b && r.i ? `***${r.text}***` : r.b ? `**${r.text}**` : r.i ? `*${r.text}*` : r.text)).join('');
}
