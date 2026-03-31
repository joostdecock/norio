// Services
import { service as coreService } from './core.mjs'
import { service as apiService } from './api.mjs'
import { service as dbService } from './db.mjs'
import { service as edaService } from './eda.mjs'
import { service as uiService } from './ui.mjs'
import { service as caService } from './ca.mjs'
import { service as cacheService } from './cache.mjs'
import { service as brokerService } from './broker.mjs'
import { service as connectorService } from './connector.mjs'
import { service as consoleService } from './console.mjs'
import { service as proxyService } from './proxy.mjs'
import { service as snmpproxyService } from './snmpproxy.mjs'
import { service as snmptrapsService } from './snmptraps.mjs'
import { service as tapService } from './tap.mjs'
import { service as watcherService } from './watcher.mjs'

/**
 * This object holds all services, where each service has some
 * properties like name, and provides the methods for the various
 * lifecycle hooks under the hooks property
 */
const services = {
  core: coreService,
  db: dbService,
  ca: caService,
  cache: cacheService,
  eda: edaService,
  proxy: proxyService,
  api: apiService,
  ui: uiService,
  broker: brokerService,
  console: consoleService,
  connector: connectorService,
  snmpproxy: snmpproxyService,
  snmptraps: snmptrapsService,
  tap: tapService,
  watcher: watcherService,
}

/*
 * This adds the service lifecycle hooks to the utils object passed in
 */
export function loadServiceLifecycleHooks(utils) {
  for (const [serviceName, service] of Object.entries(services)) {
    utils.setHooks(serviceName, service.hooks)
  }
}
