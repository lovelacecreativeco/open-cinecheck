// A loan with no end date: the camera a teacher keeps, a kit that lives in a studio. It is kept as a return time further
// off than any real one, so everything that asks "is it late?" or "is it free then?" answers right without knowing. Once
// everything is back, the booking gets the time it came back as its end (custody.ts).

/** The return time that means "no end date". The odd last digits are ones no date box can send. */
export const NO_END = '9999-12-31T00:00:00.999Z';

/** What stands where a return time would. */
export const NO_END_WORDS = 'No end date';

/** The same in an email, after “due back” or “Return by:”. */
export const NO_END_MAIL = 'whenever you are done with it (no end date)';

/** Whether a return time means "no end date". */
export const isNoEnd = (at: string | Date | null | undefined): boolean => !!at && (typeof at === 'string' ? at === NO_END : at.getTime() === Date.parse(NO_END));
