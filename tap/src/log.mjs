import pino from 'pino'

/*
 * Export the logger object
 * Note that the logger is async (non-blocking)
 */
export const log = pino({ name: 'tap', level: 20, sync: false })
