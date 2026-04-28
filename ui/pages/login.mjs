import { useAccount } from 'hooks/use-account.mjs'
import { AuthLayout } from 'components/auth/layout.mjs'
import { Login } from 'components/auth/login.mjs'

const LoginPage = () => {
  /*
   * Load the account so signing out forces a rerender
   */
  const { account, setAccount } = useAccount()

  return (
    <AuthLayout>
      <Login {...{ setAccount, account }} />
    </AuthLayout>
  )
}

export default LoginPage

export const getStaticProps = () => ({
  props: {
    title: 'Welcome to Morio',
    page: [''],
  },
})
