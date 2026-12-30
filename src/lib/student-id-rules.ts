// The shape of a student ID, shared by the core (which stores its keyed hash) and Class rosters (which checks a sheet
// before anything is stored), so the two always agree. Pure: no server code.

/** The ID as typed, made one shape: spaces and dashes out, letters in capitals ("s-1001 " → "S1001"). Never cut short:
 *  an ID over 40 characters is refused, not trimmed into someone else's. */
export const normalizeStudentId = (raw: string) => raw.normalize('NFKC').replace(/[\s‐-―-]+/g, '').toUpperCase();

/** Is this a usable ID once normalized: 3 to 40 letters and digits? */
export const studentIdOk = (raw: string) => raw.length <= 200 && /^[A-Z0-9._/]{3,40}$/.test(normalizeStudentId(raw));
