// The shared panel code runs under Bun too, and names this one function as a default that is never used here.
declare const Bun: { sleep(ms: number): Promise<void> }
