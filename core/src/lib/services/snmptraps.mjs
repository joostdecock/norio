import { chown, readFile, writeFile, mkdir } from '#shared/fs'
// Default hooks
import { defaultRecreateServiceHook, defaultRestartServiceHook } from './lifecycle-hooks.mjs'
// log & utils
import { log, utils } from '../utils.mjs'

/**
 * Service object holds the various lifecycle hook methods
 */
export const service = {
  name: 'snmptraps',
  hooks: {
    /**
     * Lifecycle hook to determine whether the container is wanted
     */
    wanted: isSnmpTrapsServiceWanted,
    /*
     * Lifecycle hook to determine whether to recreate the container
     * We just reuse the default hook here, checking for changes in
     * name/version of the container.
     */
    recreate: () => defaultRecreateServiceHook('snmptraps'),
    /**
     * Lifecycle hook to determine whether to restart the container
     * We just reuse the default hook here, checking whether the container
     * was recreated or is not running.
     */
    restart: (hookParams) => defaultRestartServiceHook('snmptraps', hookParams),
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
  const uid = utils.getPreset('MORIO_SNMPTRAPS_UID')
  const dirs = ['/etc/morio/snmptraps', '/etc/morio/snmptraps/bin', '/var/log/morio/snmptraps']
  for (const dir of dirs) {
    await mkdir(dir)
    await chown(dir, uid, uid)
  }

  /*
   * Create custom config file
   */
  const custom = `/etc/morio/snmptraps/snmptrapd_custom.conf`

  await writeFile(
    custom,
    `#
#
# Custom Morio trap handler that logs to JSON
#
traphandle default /bin/bash /var/lib/zabbix/bin/morio_trap_handler.sh

#
# Custom config from the Morio settings goes below
#
${utils.getSettings('snmptraps.snmptrapd_custom', '# (no custom config for snmptrapd)')}
`,
    log
  )
  await chown(custom, uid, uid)

  /*
   * Also write the handler itself
   */
  await writeFile(
    `/etc/morio/snmptraps/bin/morio_trap_handler.sh`,
    await readFile(`/morio/core/config/services/snmptraps_handler.sh`),
    log,
    0x755
  )

  return true
}

function isSnmpTrapsServiceWanted() {
  const sNodes = utils.getSettings('flanking_services.snmptraps.nodes', [])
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
