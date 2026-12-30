// Small things done to words, in one place.

/** One line of plain text from anything: no control characters, single spaces, at most `max` letters. */
export const oneLine = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, max) : '');
/** With a capital first letter. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Words put into HTML or SVG as words. */
export const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A file's size as people read it: "48 KB", "2.1 MB". */
export const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
/** The ids a box is described by, or nothing when there are none. */
export const described = (...ids: Array<string | false | null | undefined>) => ids.filter(Boolean).join(' ') || undefined;
