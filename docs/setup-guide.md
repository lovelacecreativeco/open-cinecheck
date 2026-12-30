# The set-up guide

**Settings → Set-up guide** asks ten short questions about how a place works (do people pay, what do they sign, what
happens when something is late) and shows what the answers would change: which plugins to install, a few of their
settings, and the words the app uses. It is for a new program, and for one that has outgrown its first set-up.

- **Nothing changes until Apply.** Each change says what it is now and what it would be, and has a tick. Only the
  ticked ones are made.
- **It only adds.** It never uninstalls a plugin, and an answer like "Nothing" leaves things as they are.
- **It is core**, like starter sets: it helps choose plugins, so it can't be one.
- An administrator (anyone whose role may change Settings) answers and applies. Others who see Settings can read
  what is waiting.

## Suggestions from an assistant

An AI assistant connected with a **Suggest settings** key ([Connecting an AI assistant (MCP)](mcp.md)) asks the same questions in conversation and can
suggest more than the questions cover: any setting of any plugin that isn't a password or key, any of the program's
words, its name and its time zone. What it suggests waits on the same page, with who suggested it and why, until someone
applies or dismisses it. At most 20 wait at once, 5 of them from one key.

A change is checked when it is suggested, when the page is shown, and again when it is applied, by the same rules as its
own settings page. Applying takes the suggestion first, so two people pressing at once apply it once.

## For developers

The questions are data in `src/lib/setup-guide.ts`; a unit test checks every answer's changes can be made. Changes are
checked and made in `src/lib/server/setup-changes.ts` and kept in `setup_proposals`
(`src/lib/server/setup-proposals.ts`). Plugins reach it through `ctx.core.setupNow`, `setupQuestions`, `proposeSetup` and
`setupProposal`; none of them can apply anything.
