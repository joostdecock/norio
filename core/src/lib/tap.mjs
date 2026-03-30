/**
 * Helper method to determine whether the tap service is wanted
 *
 * This is here to avoid import loops
 *
 * @return {bool} wanted - True if wanted, false if not
 */
export function isTapWanted(utils) {
  const globs = utils.getSettings('preseed.processors', [])

  return !Array.isArray(globs) || globs.length < 1 ? false : true
}
