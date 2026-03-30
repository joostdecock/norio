// log & utils
import { log, utils } from '../utils.mjs'
import { isContainerRunning } from '#lib/docker'
import { hookMsg } from '#config'
// Traefik config
import { ensureTraefikDynamicConfiguration } from './proxy.mjs'

/**
 * The default recreateService lifecycle hook
 *
 * Containers need to specify this hook, but for most containers
 * we just check whether the version or name has changed, and that's it.
 * So rather than create that hook for each service, we reuse this method.
 *
 * @param {string} serviceName - Name of the service
 * @param {string} hookParams.instanceName - The instance name, if it is a multi-instance service
 * @param {object} hookParams.running - Holds info of running containers
 * @param {bool} hookParams.coldStart - Whether or not this is a cold start
 * @retrun {boolean} result - True to recreate the container
 */
export function defaultRecreateServiceHook(serviceName, hookParams = {}) {
  const instanceServiceName = utils.instanceServiceName(serviceName, hookParams.instanceName)
  /*
   * If the container is not currently running, create it
   */
  const running = isContainerRunning(serviceName, hookParams.instanceName)
  if (!running) {
    log.trace(`[${instanceServiceName}] Service is not running`)
    return true
  }

  /*
   * If container name or image changes, recreate it
   */
  const config = utils.getMorioServiceConfig(serviceName, hookParams.instanceName).container
  const container = utils.getServiceState(serviceName, hookParams.instanceName)
  if (container.image !== `${config.image}:${config.tag}`) {
    log.debug(
      `[${instanceServiceName}] The container image has changed from ${container.image} to ${config.image}:${config.tag}, recreating service`
    )
    return true
  }

  /*
   * If we make it this far, do not recreate the container
   */
  log.debug(`[${instanceServiceName}] The service does not need to be recreated`)
  return false
}

/**
 * The default restartService lifecycle hook
 *
 * Containers need to specify this hook, but for most containers
 * we just check whether the container was just (re)created or is
 * not running, and that's it.
 * So rather than create that hook for each service, we reuse this method.
 *
 * @param {string} serviceName - Name of the service
 * @param {boolean} hookParams.recreate - Whether the container was just (re)created
 * @retrun {boolean} result - True to restart the container
 */
export async function defaultRestartServiceHook(serviceName, { recreate, instanceName = false }) {
  /*
   * If there is a traefik config to be generated, do it here
   */
  await ensureTraefikDynamicConfiguration(utils.getMorioServiceConfig(serviceName, instanceName))

  /*
   * If the service was recreated, or its status is not ok,
   * always restart it. In all other cases, leave it as is.
   */
  const running = isContainerRunning(serviceName)
  const restart = recreate || !running ? true : false
  log.debug(
    `[${utils.instanceServiceName(serviceName, instanceName)}] ${restart ? 'Re' : 'Not re'}starting service`
  )

  return restart
}

export async function runHook(hookName, serviceName, hookParams = {}) {
  const instanceServiceName = utils.instanceServiceName(serviceName, hookParams.instanceName)
  let result = true
  const hookMethod = utils.getHook(serviceName, hookName)
  if (!hookMethod) return result

  try {
    log.trace(`[${instanceServiceName}] Running ${hookName} hook`)
    result = await hookMethod(hookParams)
  } catch (err) {
    log.warn(err, `[${instanceServiceName}] Error in the ${hookName} hook`)
  }

  if (!result) {
    if (['wanted', 'recreate', 'restart'].includes(hookName))
      log.debug(`[${instanceServiceName}] ${hookMsg.ko[hookName]}`)
    else log.warn(`[${instanceServiceName}] The ${hookName} hook failed`)
  }

  return result
}
