// A secret that is only compared is kept as its fingerprint: whoever reads the database can't use it.
import { createHash } from 'node:crypto';

/** The SHA-256 fingerprint of a text, in hex. */
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
