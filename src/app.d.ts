declare global {
	namespace App {
		interface Error {
			message: string;
			/** A public address that isn't here keeps the front's menu (src/routes/[...short=short]). */
			site?: import('$lib/server/site').Front;
			/** The page to go back to, when a file opened from it isn't there (src/lib/server/missing.ts). */
			back?: { label: string; href: string };
		}
		interface PageState {
			/** A page that is slid in over this one (src/lib/side-page.ts). */
			side?: import('$lib/side-page').Side;
		}
		interface Locals {
			/** `role` is the built-in one (a custom role's people are 'staff'); what they may do is `all` and `perms`, read
			 *  with `can` from $lib/permissions (opencinecheck.com/docs/settings/roles). */
			staff: { id: number; name: string; email: string; role: 'admin' | 'staff'; roleName: string; all: boolean; perms: string[] } | null;
			/** The page this browser is locked to as a kiosk (src/lib/server/kiosk.ts), or null. */
			kiosk: string | null;
			/** The page the lock was made on (a kiosk's start screen); `kiosk` is the one of its pages this request is on. */
			kioskHome: string | null;
			/** On a demo server (opencinecheck.com/docs/hosting/demo), the copy this visitor has. Not set on any other server. */
			demo?: { kind: 'rental' | 'school'; mails: number; note?: string } | null;
		}
	}
}
export {};
