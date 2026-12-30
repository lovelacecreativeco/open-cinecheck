// The pure rules of a rental house's documents (unit-tested in tests/unit/rental-documents.test.ts): the letters of a
// quote's versions and when one may be chosen, and the order a contract is signed in.

/** A quote has at most this many versions (A to E). */
export const MAX_VERSIONS = 5;
export const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

/** The next free letter, or null once all five are used. */
export function nextLetter(used: Array<string | null>): string | null {
	return LETTERS.find((l) => !used.includes(l)) ?? null;
}

/** A version's number: the quote's number and its letter ("Q-2026-0004-B"); a quote with one version keeps its own. */
export const versionNumber = (base: string, letter: string | null, versions: number) => (versions > 1 && letter ? `${base}-${letter}` : base);

export interface VersionRow { id: number; version?: string | null; status: string; version_state?: string | null; valid_until: string }

/** One version's state on a day: draft, sent, accepted, declined, not chosen (another version was) or expired. */
export function versionState(v: VersionRow, today: string): string {
	if (v.version_state === 'not_chosen') return 'not_chosen';
	return v.status === 'sent' && v.valid_until < today ? 'expired' : v.status;
}

/** The whole quote's state: accepted once any version is, else declined, expired, sent or draft. */
export function groupState(vs: VersionRow[], today: string): string {
	const s = vs.map((v) => versionState(v, today));
	if (s.includes('accepted')) return 'accepted';
	if (s.includes('draft')) return 'draft';
	if (s.includes('sent')) return 'sent';
	if (s.includes('expired')) return 'expired';
	return 'declined';
}

/** Why this version can't be chosen now, in words for the customer; null when it can. */
export function chooseProblem(vs: VersionRow[], versionId: number, today: string): string | null {
	const v = vs.find((x) => x.id === versionId);
	if (!v) return 'That version isn’t part of this quote. Choose one of the versions shown.';
	const chosen = vs.find((x) => versionState(x, today) === 'accepted');
	if (chosen) return chosen.id === v.id ? null : `Version ${chosen.version} was chosen already, so this quote is decided. To change it, ask the people who sent it.`;
	const state = groupState(vs, today);
	if (state === 'declined') return 'This quote was declined, so a version can’t be chosen now. Ask for a new one.';
	if (state === 'draft') return 'This quote hasn’t been sent yet.';
	const st = versionState(v, today);
	if (st === 'expired' || state === 'expired') return 'This quote has expired, so a version can’t be chosen now. Ask for a new one.';
	if (st !== 'sent') return 'This version can’t be chosen now.';
	return null;
}

/** A contract's state: issued (waiting for the customer), signed by the customer (waiting for staff), signed, turned down, void. */
export type ContractState = 'issued' | 'customer_signed' | 'signed' | 'declined' | 'void';
export function contractState(c: { status: string; declined_at?: string | null }, roles: string[]): ContractState {
	if (c.status === 'void') return 'void';
	if (c.declined_at) return 'declined';
	const cust = roles.includes('customer'), staff = roles.includes('staff');
	if (cust && staff) return 'signed';
	if (cust) return 'customer_signed';
	return 'issued';
}
/** Why this person can't sign now, in words; null when they can. The customer signs first, then staff countersign. */
export function contractSignProblem(state: ContractState, role: 'customer' | 'staff'): string | null {
	if (state === 'void') return 'This contract was voided, so it can’t be signed. Ask for the one that replaced it.';
	if (state === 'declined') return role === 'customer' ? 'You turned this contract down. Ask for a new one if you change your mind.' : 'The customer turned this contract down. Make a new one.';
	if (state === 'signed') return 'This contract is signed by both sides already.';
	if (role === 'customer' && state === 'customer_signed') return 'You signed this contract already. It is waiting for our countersignature.';
	if (role === 'staff' && state === 'issued') return 'The customer signs first. Send them the link, then countersign here.';
	return null;
}
export const CONTRACT_STATUS: Record<ContractState, { text: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = {
	issued: { text: 'Waiting for the customer to sign', tone: 'warn' },
	customer_signed: { text: 'Signed by the customer; waiting for staff', tone: 'warn' },
	signed: { text: 'Signed', tone: 'ok' },
	declined: { text: 'Turned down by the customer', tone: 'danger' },
	void: { text: 'Void', tone: 'danger' }
};
