import { generateTraefikConfig } from './index.mjs'

/*
 * This is kept out of the full config to facilitate
 * pulling images with the pull-oci run script
 */
export const pullConfig = {
  // Image to run
  image: 'zabbix/zabbix-snmptraps',
  // Image tag (version) to run
  tag: 'alpine-7.4.7',
}

/*
 * Export a single method that resolves the service configuration
 */
export const resolveServiceConfiguration = ({ utils }) => {
  /*
   * Make it easy to test production containers in a dev environment
   */
  const PROD = utils.isProduction()

  return {
    /**
     * Container configuration
     *
     * @param {object} config - The high-level Morio configuration
     * @return {object} container - The container configuration
     */
    container: {
      ...pullConfig,
      // Name to use for the running container
      container_name: 'snmptraps',
      // Don't attach to the default network
      networks: { default: null },
      // Instead, attach to the morio network
      network: utils.getPreset('MORIO_NETWORK'),
      // Environment
      environment: {},
      // Ports
      // We need to expose this directly. If we proxy it, we loose the source IP.
      ports: ['162:1162/udp'],
      // Volumes
      volumes: PROD
        ? [
            `${utils.getPreset('MORIO_CONFIG_ROOT')}/snmptraps/mibs:/var/lib/zabbix/mibs`,
            `${utils.getPreset('MORIO_CONFIG_ROOT')}/snmptraps/bin:/var/lib/zabbix/bin`,
            `${utils.getPreset('MORIO_CONFIG_ROOT')}/snmptraps/snmptrapd_custom.conf:/var/lib/zabbix/snmptrapd_config/snmptrapd_custom.conf`,
            `${utils.getPreset('MORIO_LOG_ROOT')}/snmptraps:/var/lib/zabbix/snmptraps`,
          ]
        : [
            `${utils.getPreset('MORIO_GIT_ROOT')}/data/config/snmptraps/mibs:/var/lib/zabbix/mibs`,
            `${utils.getPreset('MORIO_GIT_ROOT')}/data/config/snmptraps/bin:/var/lib/zabbix/bin`,
            `${utils.getPreset('MORIO_GIT_ROOT')}/data/config/snmptraps/snmptrapd_custom.conf:/var/lib/zabbix/snmptrapd_config/snmptrapd_custom.conf`,
            `${utils.getPreset('MORIO_GIT_ROOT')}/data/logs/snmptraps:/var/lib/zabbix/snmptraps`,
          ],
    },
  }
}
