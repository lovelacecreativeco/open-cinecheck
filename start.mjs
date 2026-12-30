// `npm start`: the built server, with room for a 20 MB spreadsheet or plugin file (Node's adapter allows 512 KB by
// default). An explicit BODY_SIZE_LIMIT in the environment wins.
process.env.BODY_SIZE_LIMIT ??= '25M';
await import('./build/index.js');
