// The most a spreadsheet or a gear list may bring at once. One big file is read in one go, and everybody else waits meanwhile.

/** The most lines one sheet may have. */
export const MAX_SHEET_ROWS = 20000;
/** The largest file a sheet takes (the server's BODY_SIZE_LIMIT must be above it: 25M in the Docker image). */
export const MAX_SHEET_BYTES = 20_000_000;
/** What this server takes: those two, and the most labeled pieces that lines of several may add. A demo server takes less
 *  (opencinecheck.com/docs/hosting/demo). */
export const sheetLimits = { rows: MAX_SHEET_ROWS, bytes: MAX_SHEET_BYTES, labeled: 5000 };
