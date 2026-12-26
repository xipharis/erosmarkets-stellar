// The secret a server needs to run the operator: its own six keys out of the local key file, checked against the deployment.
//   npx tsx ops/operator-keys.ts | <the platform's command that reads a secret>      or      npx tsx ops/operator-keys.ts <new file>
import { writeFileSync } from 'node:fs'
import { OPERATOR_ROLES, operatorKeys, record, savedKeys } from './env.ts'

const [file] = process.argv.slice(2)
if (!file && process.stdout.isTTY) throw new Error('This would show the keys on the screen. Pipe the output or name a new file.')
const saved = savedKeys(), secret = JSON.stringify(Object.fromEntries(OPERATOR_ROLES.map((r) => [r, saved[r]])))
operatorKeys(secret, record().roles)
if (file) writeFileSync(file, secret, { mode: 0o600, flag: 'wx' })
else process.stdout.write(secret)
