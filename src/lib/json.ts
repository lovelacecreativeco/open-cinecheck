// JSON kept in the database, read back carefully: a row somebody's hand or an old version left broken never stops a page.

/** What a stored text holds, or `otherwise` when it is empty, null or not JSON. */
export function readJson<T>(text: string | null | undefined, otherwise: T): T {
	try {
		return (JSON.parse(text || 'null') as T | null) ?? otherwise;
	} catch {
		return otherwise;
	}
}
