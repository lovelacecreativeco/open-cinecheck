// What a plugin page's component gets, read from the function that loads it, so the two can't drift apart.

/** What `load` answers when there is a page to draw: without its redirects and its "not here". */
export type PageData<Load extends (...args: never[]) => Promise<unknown>> = Exclude<Awaited<ReturnType<Load>>, { missing: string } | { redirect: string } | null | undefined>;
