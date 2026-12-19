// Why did a transaction fail?   npx tsx ops/why.ts <hash>
import { reason } from './chain.ts'
console.log(await reason(process.argv[2] ?? ''))
