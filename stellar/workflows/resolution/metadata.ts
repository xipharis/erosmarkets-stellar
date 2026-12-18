// These bytes belong ONLY to the local simulation. They are synthetic test data.
// No registered Chainlink workflow or real owner is represented by these values.
export const workflowName = '0x65726f732d64756d6d79' as const // ASCII eros-dummy, 10 bytes
export const workflowOwner = '0x45524f532d544553544e45542d44554d4d593031' as const // EROS-TESTNET-DUMMY01, 20 bytes
export const reportId = '0x0001' as const // 2 bytes
export const metadataSuffix = (workflowName + workflowOwner.slice(2) + reportId.slice(2)) as `0x${string}`
