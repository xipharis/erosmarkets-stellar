// The app and the operator on Azure Container Apps. The commands are in docs/RUNBOOK.md.
param location string = resourceGroup().location
@description('An existing Azure Container Registry in this resource group that holds both images.')
param registryName string
param tag string
@description('The site\'s own domain. Empty until its DNS records and certificates exist (docs/RUNBOOK.md).')
param domain string = ''

@secure()
@description('The operator\'s six keys, from stellar/clients/ops/operator-keys.ts. Empty leaves the operator as it is.')
param operatorKeys string = ''
@secure()
param creditedApiKey string = ''
@secure()
param geminiApiKey string = ''
@secure()
param groqApiKey string = ''
@secure()
@description('Turns on the paid data for AI agents. Empty keeps it off.')
param x402FacilitatorApiKey string = ''

var name = 'eros-markets'
var share = 'operator-evidence'
var roles = loadJsonContent('../stellar/deployments/testnet.json', 'roles')
var acrPull = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')

// A secret may not be empty, so only the ones given exist.
var operatorSecrets = filter([
  { name: 'eros-operator-keys', env: 'EROS_OPERATOR_KEYS', value: operatorKeys }
  { name: 'credited-api-key', env: 'CREDITED_API_KEY', value: creditedApiKey }
  { name: 'gemini-api-key', env: 'GEMINI_API_KEY', value: geminiApiKey }
  { name: 'groq-api-key', env: 'GROQ_API_KEY', value: groqApiKey }
], s => !empty(s.value))
var hosts = empty(domain) ? [] : [domain, 'www.${domain}']
var paid = !empty(x402FacilitatorApiKey)

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: name
  location: location
}
resource pull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, acrPull)
  scope: registry
  properties: { principalId: identity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: acrPull }
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: name
  location: location
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}
resource environment 'Microsoft.App/managedEnvironments@2026-07-01' = {
  name: name
  location: location
  properties: {
    // Left out, Azure may choose an express environment, which has no storage for the operator.
    environmentMode: 'WorkloadProfiles'
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: { customerId: logs.properties.customerId, sharedKey: logs.listKeys().primarySharedKey }
    }
  }
  resource evidence 'storages' = {
    name: share
    properties: { azureFile: { accountName: storage.name, accountKey: storage.listKeys().keys[0].value, shareName: storage::files::evidence.name, accessMode: 'ReadWrite' } }
  }
}
// Keeps the AI panel's evidence, the only thing the operator writes.
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'eros${uniqueString(resourceGroup().id)}'
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: { allowBlobPublicAccess: false, minimumTlsVersion: 'TLS1_2', supportsHttpsTrafficOnly: true }
  resource files 'fileServices' = {
    name: 'default'
    resource evidence 'shares' = {
      name: share
      properties: { shareQuota: 5 }
    }
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${name}-app'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
  dependsOn: [pull]
  properties: {
    environmentId: environment.id
    configuration: {
      ingress: { external: true, targetPort: 3000, allowInsecure: false, customDomains: [for host in hosts: {
        name: host, bindingType: 'SniEnabled', certificateId: resourceId('Microsoft.App/managedEnvironments/managedCertificates', name, replace(host, '.', '-'))
      }] }
      registries: [{ server: registry.properties.loginServer, identity: identity.id }]
      secrets: paid ? [{ name: 'x402-facilitator-api-key', value: x402FacilitatorApiKey }] : []
    }
    template: {
      containers: [{
        name: 'app'
        image: '${registry.properties.loginServer}/eros-app:${tag}'
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: paid ? [{ name: 'X402_FACILITATOR_API_KEY', secretRef: 'x402-facilitator-api-key' }, { name: 'X402_PAY_TO', value: roles.lp }] : []
      }]
      // One copy: it remembers which x402 payments it has served, and shares its price history between visitors.
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource operator 'Microsoft.App/containerApps@2024-03-01' = if (!empty(operatorKeys)) {
  name: '${name}-operator'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
  dependsOn: [pull]
  properties: {
    environmentId: environment.id
    configuration: {
      // A new release starts before the old one stops. It then waits until the old one has been silent (ops/guard.ts).
      activeRevisionsMode: 'Single'
      registries: [{ server: registry.properties.loginServer, identity: identity.id }]
      secrets: map(operatorSecrets, s => { name: s.name, value: s.value })
    }
    template: {
      terminationGracePeriodSeconds: 120 // a market cycle in progress may finish
      containers: [{
        name: 'operator'
        image: '${registry.properties.loginServer}/eros-operator:${tag}'
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: concat([{ name: 'PORT', value: '8080' }], map(operatorSecrets, s => { name: s.env, secretRef: s.name }))
        probes: [{ type: 'Liveness', httpGet: { path: '/health', port: 8080 }, initialDelaySeconds: 10, periodSeconds: 30, failureThreshold: 3 }]
        volumeMounts: [{ volumeName: share, mountPath: '/app/stellar/artifacts/panel' }]
      }]
      volumes: [{ name: share, storageType: 'AzureFile', storageName: environment::evidence.name, mountOptions: 'uid=1000,gid=1000,dir_mode=0700,file_mode=0600' }]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output url string = 'https://${app.properties.configuration.ingress.fqdn}'
