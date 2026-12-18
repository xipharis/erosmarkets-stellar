// Node-only launcher. No filesystem access is granted to the Wasm guest.
import { readFileSync } from 'node:fs'
import host from '../../target/codex/cre/smoke.cjs'
const path = '../../target/codex/cre/'
const live = process.argv.includes('--replay')
host.run(
  readFileSync(path + 'workflow.wasm'),
  live ? readFileSync(path + 'dummy.xdr', 'utf8').trim() : undefined,
)
