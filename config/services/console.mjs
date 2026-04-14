import { generateTraefikConfig } from './index.mjs'

/*
 * This is kept out of the full config to facilitate
 * pulling images with the pull-oci run script
 */
export const pullConfig = {
  // Image to run
  image: 'redpandadata/console',
  // Image tag (version) to run
  tag: 'v3.2.2',
}

/*
 * Export a single method that resolves the service configuration
 */
export const resolveServiceConfiguration = ({ utils }) => ({
  /**
   * Container configuration
   *
   * @param {object} config - The high-level Morio configuration
   * @return {object} container - The container configuration
   */
  container: {
    ...pullConfig,
    // Name to use for the running container
    container_name: 'console',
    // Don't attach to the default network
    networks: { default: null },
    // Instead, attach to the morio network
    network: utils.getPreset('MORIO_NETWORK'),
    // Command
    command: ['/app/console', '-config.filepath /etc/morio/console/config.yaml'],
    // Entrypoint
    entrypoint: '/bin/sh',
    environment: {
      CONFIG_FILEPATH: '/etc/morio/console/config.yaml',
    },
    // Volumes
    volumes: [`${utils.getPreset('MORIO_CONFIG_ROOT')}/console:/etc/morio/console`],
  },
  traefik: {
    console: generateTraefikConfig(utils, {
      service: 'console',
      prefixes: [
        `/${utils.getPreset('MORIO_CONSOLE_PREFIX')}`,
        `/redpanda.api`
      ],
      priority: 666,
    })
      /*
       * Middleware to add Morio service header
       */
      .set(
        'http.middlewares.console-service-header.headers.customRequestHeaders.X-Morio-Service',
        'console'
      )
      /*
       * Add middleware to router
       * The order in which middleware is loaded matters. Auth should go last.
       */
      .set('http.routers.console.middlewares', [
        'strip-auth-headers@file',
        'console-service-header@file',
        'morio-auth@file',
        'pretty-errors@file',
      ]),
  },
  /*
   * Console configuration
   */
  console: {
    kafka: {
      brokers: utils
        .getBrokerFqdns()
        .map((fqdn) => `${fqdn}:${utils.getPreset('MORIO_BROKER_KAFKA_API_EXTERNAL_PORT')}`),
      clientId: `console_${utils.getNodeSerial()}`,
      sasl: {
        enabled: false,
        impersonateUser: false,
      },
      tls: {
        enabled: true,
        caFilepath: '/etc/morio/console/tls-ca.pem',
        certFilepath: '/etc/morio/console/tls-cert.pem',
        keyFilepath: '/etc/morio/console/tls-key.pem',
        insecureSkipTlsVerify: false,
      },
    },
    redpanda: {
      adminApi: {
        authentication: {
          impersonateUser: false
        },
        enabled: true,
        tls: {
          // No TLS over the internal Docker network
          enabled: false,
        },
        urls: [`http://morio-broker.internal:9644`]
      },
    },
    schemaRegistry: {
      authentication: {
        impersonateUser: false
      },
      enabled: false
    },
    server: {
      basePath: utils.getPreset('MORIO_CONSOLE_PREFIX'),
    },
  },
})
