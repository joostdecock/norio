/*
 * Pino is the logging library we use
 * See: https://github.com/pinojs/pino
 */
import pino from 'pino'
import { getPreset } from '#config'
import { levels } from '#shared/logger'

// Log level
export const level = getPreset('MORIO_API_LOG_LEVEL')

// The root logger
const logger = pino({
  name: 'api',
  level: levels[level] ? levels[level] : 30,
})

const childLogger = (log_type) =>
  logger.child({
    log_type,
    labels: {
      'morio.module': 'linux-morio-api',
      'morio.dataset': log_type,
    },
  })

// Create the various child loggers
export const apiLog = childLogger('api')
export const accessLog = childLogger('access')
export const auditLog = childLogger('audit')
export const authLog = childLogger('auth')
export const clientLog = childLogger('client')

// The default logger
export const log = apiLog
