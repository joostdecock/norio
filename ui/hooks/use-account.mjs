import { useApi } from 'hooks/use-api.mjs'
import { LoadingStatusContext } from 'context/loading-status.mjs'
import { useState, useEffect, useContext } from 'react'

export const useAccount = () => {
  const [account, setAccount] = useState(undefined)

  /*
   * API client
   */
  const { api } = useApi()

  /*
   * Loading context
   */
  const { setLoadingStatus } = useContext(LoadingStatusContext)

  /*
   * Helper method to log out/end the session
   * Note that when account is false we are explicitly logged out
   * Whereas when it is undefined, it means we haven't figured it out yet
   */
  const logout = () => setAccount(false)

  /*
   * Helper method to renew the token
   * Which really means to renew the cookie
   */
  const renewToken = async () => {
    setLoadingStatus([true, 'Attempting to renew token'])
    const result = await api.renewToken()
    if (result[1] === 200) setLoadingStatus([true, 'Token renewed', true, true])
    else setLoadingStatus([true, `Failed to renew token`, true, false])
  }

  /*
   * Hit the /whoami endpoint on load
   */
  useEffect(() => {
    whoIsThis(api, setAccount, logout)
  }, [api])


  return {
    account,
    setAccount,
    logout,
    renewToken,
    /*
     * Add these for easy access to destructuring
     */
    provider: account?.provider,
    role: account?.role,
    user: account?.user,
    maxRole: account?.maxrole,
  }
}

async function whoIsThis(api, setAccount, logout) {
  let result
  try {
    result = await api.whoAmI()
    if (![200, 304, 429].includes(result[1])) logout()
    else setAccount(result[0])
  }
  catch (err) {
    console.log(`Failed to check account status: ${err.message}`)
  }
}
