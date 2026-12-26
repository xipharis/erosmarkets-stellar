using 'main.bicep'

// Secrets come from the shell, so they reach neither a file nor a command line.
param registryName = readEnvironmentVariable('EROS_REGISTRY')
param tag = readEnvironmentVariable('EROS_TAG')
param operatorKeys = readEnvironmentVariable('EROS_OPERATOR_KEYS', '')
param creditedApiKey = readEnvironmentVariable('CREDITED_API_KEY', '')
param geminiApiKey = readEnvironmentVariable('GEMINI_API_KEY', '')
param groqApiKey = readEnvironmentVariable('GROQ_API_KEY', '')
param x402FacilitatorApiKey = readEnvironmentVariable('X402_FACILITATOR_API_KEY', '')
