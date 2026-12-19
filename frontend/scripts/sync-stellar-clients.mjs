// npm copies the local Stellar clients into node_modules when it installs. Refresh that copy, so an edit there is what
// gets checked and built here.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../stellar/clients/src', import.meta.url)), to = fileURLToPath(new URL('../node_modules/@eros/stellar-clients/src', import.meta.url));
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
