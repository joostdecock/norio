import { generateTraefikConfig } from './index.mjs'

/*
 * This is kept out of the full config to facilitate
 * pulling images with the pull-oci run script
 */
export const pullConfig = {
  // Image to run
  image: 'quay.io/prometheus/snmp-exporter',
  // Image tag (version) to run
  tag: 'v0.30.1',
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
      container_name: 'snmpproxy',
      // Don't attach to the default network
      networks: { default: null },
      // Instead, attach to the morio network
      network: utils.getPreset('MORIO_NETWORK'),
      // Environment
      environment: {},
      // Ports
      ports: [],
      // Volumes
      volumes: PROD
        ? [
            `${utils.getPreset('MORIO_CONFIG_ROOT')}/snmpproxy/morio.yml:/etc/snmp_exporter/morio.yml`,
          ]
        : [
            `${utils.getPreset('MORIO_GIT_ROOT')}/data/config/snmpproxy/morio.yml:/etc/snmp_exporter/morio.yml`,
          ],
      // Command
      command: [
        '--config.file=/etc/snmp_exporter/snmp.yml',
        '--config.file=/etc/snmp_exporter/morio.yml',
      ],
    },
    /*
     * Traefik (proxy) configuration for the watcher service
     */
    traefik: {
      snmpproxy: generateTraefikConfig(utils, {
        service: 'snmpproxy',
        prefixes: [utils.getPreset('MORIO_SNMPPROXY_PREFIX')],
        priority: 666,
      })
        /*
         * Middleware to handle the URL prefix
         */
        .set(
          'http.middlewares.snmpproxy-prefix.replacepathregex.regex',
          `^${utils.getPreset('MORIO_SNMPPROXY_PREFIX')}/(.*)`
        )
        .set('http.middlewares.snmpproxy-prefix.replacepathregex.replacement', '/$1')
        /*
         * Middleware to add Morio service header
         */
        .set(
          'http.middlewares.snmpproxy-service-header.headers.customRequestHeaders.X-Morio-Service',
          'snmpproxy'
        )
        /*
         * Middleware for central authentication/access control
         */
        .set(
          'http.middlewares.snmpproxy-auth.forwardAuth.address',
          `http://${utils.getPreset('MORIO_CONTAINER_PREFIX')}api.internal:${utils.getPreset('MORIO_API_PORT')}/auth`
        )
        .set('http.middlewares.snmpproxy-auth.forwardAuth.authResponseHeadersRegex', `^X-Morio-`)
        /*
         * Add middlewares to router
         * The order in which middleware is loaded matters. Prefix shoud go first, auth last.
         */
        .set('http.routers.snmpproxy.middlewares', [
          'strip-auth-headers@file',
          'snmpproxy-prefix@file',
          'snmpproxy-service-header@file',
          'snmpproxy-auth@file',
        ]),
    },
  }
}
