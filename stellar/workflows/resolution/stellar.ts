import './javy'
// Javy supports only parameterless exported functions.
import { handler, HTTPCapability, Runner } from '@chainlink/cre-sdk'
import { onStellarResolutionRequested, type Config } from './handler'
import { configSchema } from './report'

export async function main() {
  const runner = await Runner.newRunner<Config>({ configSchema })
  await runner.run(() => [
    handler(new HTTPCapability().trigger({ authorizedKeys: [] }), onStellarResolutionRequested),
  ])
}
