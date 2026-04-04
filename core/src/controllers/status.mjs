import { utils } from '../lib/utils.mjs'
import { statusCodes } from '#shared/errors'
//import { forceUpdateRunningServicesState } from '../lib/docker.mjs'

/**
 * This status controller handles the MORIO status endpoint
 *
 * @returns {object} Controller - The status controller object
 */
export function Controller() {}

/**
 * Status
 *
 * This returns the current status
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.status = async function (req, res) {
  return res.send(getStatus()).end()
}

/**
 * Get reload data / Used by API to bootstrap itself
 *
 * This returns the current status, config, settings, and so on.
 * Everything required for the API to find its feet.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.getReloadData = async function (req, res) {
  const data = getStatus()
  /*
   * Include the bootstrap secret so the API can authenticate subsequent Core requests.
   * This endpoint is IP-restricted to the API container (see routes/status.mjs).
   */
  data.core_secret = utils.getBootstrapSecret()
  if (!utils.isEphemeral()) {
    data.sanitized_settings = utils.getSanitizedSettings()
    data.settings = utils.getSettings()
    data.keys = utils.getKeys()
  } else
    data.subca = utils.getSubcaSerial()
      ? {
          serial: utils.getSubcaSerial(),
          csr: utils.getSubcaCsr(),
        }
      : false

  data.presets = utils.getPresets()

  return res.status(200).send(data)
}

/**
 * Get a service name for a given IP on the Docker network
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.getServiceNameFromIp = async function (req, res) {
  const data = await utils.getServicesState()
  for (const service of Object.keys(data)) {
    // Handle multi-instance services
    if (typeof data[service] === 'object' && !data[service].name) {
      for (const instance of Object.keys(data[service])) {
        if (data[service][instance].ip === req.params.ip)
          return res.status(200).send({
            service,
            instance,
            name: data[service][instance].name.slice(1),
            ip: data[service][instance].ip,
          })
      }
    } else {
      // And of course regular services too
      if (data[service].ip === req.params.ip)
        return res.status(200).send({
          service,
          instance: false,
          name: data[service].name.slice(1),
          ip: data[service].ip,
        })
    }
  }

  return res.status(404).send()
}

/*
 * Helper method to construct the status object
 */
function getStatus() {
  const ephemeral = utils.isEphemeral()
  const data = {
    info: utils.getInfo(),
    status: {
      ...utils.getStatus(true),
      cluster_leader: {
        serial: utils.getLeaderSerial(),
        uuid: utils.getLeaderUuid(),
      },
    },
    nodes: utils.getClusterNodes(),
    node: {
      uptime: utils.getUptime(),
      cluster: ephemeral ? undefined : utils.getClusterUuid(),
      node: ephemeral ? undefined : utils.getNodeUuid(),
      node_serial: ephemeral ? undefined : utils.getNodeSerial(),
      ephemeral,
      ephemeral_uuid: ephemeral ? utils.getEphemeralUuid() : undefined,
      subca_serial: ephemeral ? utils.getSubcaSerial() : undefined,
      subca_csr: ephemeral ? utils.getSubcaCsr() : undefined,
      reload_count: utils.getReloadCount(),
      config_resolved: utils.isConfigResolved(),
      settings_serial: utils.getSettingsSerial(),
    },
  }
  if (statusCodes[data.status.cluster.code])
    data.status.cluster.msg = statusCodes[data.status.cluster.code]

  return data
}
