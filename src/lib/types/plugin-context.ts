// The parts of a plugin's context that its own functions ask for. A function that takes one of these can be called from a
// page, a hook, the API and a test alike.
import type { HookContext, PageContext } from '../plugin-api.ts';

/** The database, the core, the clock and who asks. */
export type WorkContext = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'staffId'>;
/** The same with the plugin's settings. */
export type SetContext = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'staffId' | 'settings'>;
/** Without the time zone, for work that writes no day. */
export type PlainContext = Pick<HookContext, 'db' | 'core' | 'now' | 'staffId'>;
/** A page's action, with what was posted. */
export type Posted = PageContext & { form: FormData };
/** An API address's context: a hook's, and the program's own address for links. */
export type ApiContext = HookContext & { origin: string };
