// Runs with every test file: the databases it made go when it is done, after its own clean-up.
import { afterAll } from 'vitest';
import { dropFresh } from './fresh-db.ts';

afterAll(dropFresh);
