import { writeYamlFile, mkdir } from '#shared/fs'
// Default hooks
import { defaultRecreateServiceHook, defaultRestartServiceHook } from './lifecycle-hooks.mjs'
// log & utils
import { log, utils } from '../utils.mjs'

/**
 * Service object holds the various lifecycle hook methods
 */
export const service = {
  name: 'snmpproxy',
  hooks: {
    /**
     * Lifecycle hook to determine whether the container is wanted
     */
    wanted: isSnmpProxyServiceWanted,
    /*
     * Lifecycle hook to determine whether to recreate the container
     * We just reuse the default hook here, checking for changes in
     * name/version of the container.
     */
    recreate: () => defaultRecreateServiceHook('snmpproxy'),
    /**
     * Lifecycle hook to determine whether to restart the container
     * We just reuse the default hook here, checking whether the container
     * was recreated or is not running.
     */
    restart: (hookParams) => defaultRestartServiceHook('snmpproxy', hookParams),
    /**
     * Lifecycle hook for anything to be done prior to creating the container
     *
     * Write out the heartbeat.yml file as it will be volume-mapped,
     * so we need to write it to disk first so it's available
     */
    precreate: ensureLocalPrerequisites,
  },
}

async function ensureLocalPrerequisites() {
  /*
   * Make sure the folders exist, and are writable
   */
  const dir = '/etc/morio/snmpproxy'
  await mkdir(dir)

  /*
   * Write out snmp.yml based on the settings
   */
  const config = utils.getSettings('snmpproxy', {})
  const file = `${dir}/morio.yml`
  log.debug('SNMP Proxy: Creating config file')
  await writeYamlFile(file, config, log, 0o644)

  return true
}

function isSnmpProxyServiceWanted() {
  const sNodes = utils.getSettings('flanking_services.snmpproxy.nodes', [])
  if (sNodes.includes(utils.getNodeFqdn())) return true
  /*
   * If there are explicit nodes, we are not part of them.
   * So do not run this service.
   */
  if (sNodes.length > 0) return false
  /*
   * No explicit watcher node configured.
   * We will run it on the node with the lowest serial.
   * First we check flanking nodes, finally we try broker nodes.
   */
  if (utils.getFlankingCount() > 0)
    return utils.getNodeSerial() === utils.getLowestFlankingNodeSerial() ? true : false
  else return utils.getNodeSerial() === utils.getLowestBrokerNodeSerial() ? true : false
}
