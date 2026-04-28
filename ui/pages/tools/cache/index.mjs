// Context
import { LoadingStatusContext } from 'context/loading-status.mjs'
// Hooks
import { useState, useContext } from 'react'
import { useApi } from 'hooks/use-api.mjs'
import { useSelection } from 'hooks/use-selection.mjs'
// Components
import { PageWrapper } from 'components/layout/page-wrapper.mjs'
import { ContentWrapper } from 'components/layout/content-wrapper.mjs'
import { UlIcon, StorageIcon, TrashIcon } from 'components/icons.mjs'
import { StringInput } from 'components/inputs.mjs'
import { PageLink } from 'components/link.mjs'

const CachePage = (props) => (
  <PageWrapper {...props}>
    <ContentWrapper {...props} Icon={StorageIcon} title={props.title}>
      <div className="max-w-4xl">
        <CacheManager />
      </div>
    </ContentWrapper>
  </PageWrapper>
)

export default CachePage

export const getStaticProps = () => ({
  props: {
    title: 'Cache',
    page: ['tools', 'cache'],
  },
})

/**
 * The actual component, in case we want to extract it for re-use later
 */
export const CacheManager = () => {
  /*
   * State
   */
  const [keys, setKeys] = useState([])
  const [glob, setGlob] = useState('')
  const [refresh, setRefresh] = useState(1)

  /*
   * Loading context
   */
  const { setLoadingStatus, LoadingProgress } = useContext(LoadingStatusContext)

  /*
   * We'll need the API
   */
  const { api } = useApi()
  // useSelection wants an array of objects with an id
  const sorted = keys.sort().map(id => ({ id }))
  const { count, selection, setSelection, toggle, toggleAll } = useSelection(sorted)

  /*
   * Method that triggers the API request
   */
  const cacheGlob = async () => {
    setLoadingStatus([true, 'Contacting Morio API'])
    const [body, status] = await api.cacheGlob(glob)
    if (status === 200) {
      setKeys(body.sort())
      setLoadingStatus([true, `Found ${body.length} keys`, true, true])
    } else if (status === 403 && body.title) {
      setLoadingStatus([true, `Access denied when contacting the API`, true, false])
    } else {
      setLoadingStatus([true, 'Failed to load keys from the API', true, false])
    }
  }
  const cacheList = async () => {
    setLoadingStatus([true, 'Contacting Morio API'])
    const [body, status] = await api.cacheList()
    if (status === 200) {
      setKeys(body.sort())
      setLoadingStatus([true, `Found ${body.length} keys`, true, true])
    } else if (status === 403 && body.title) {
      setLoadingStatus([true, `Access denied when contacting the API`, true, false])
    } else {
      setLoadingStatus([true, 'Failed to load keys from the API', true, false])
    }
  }
  // Helper to delete one or more entries
  const removeSelectedEntries = async () => {
    let i = 0
    for (const id in selection) {
      i++
      await api.deleteCacheKey(id)
      setLoadingStatus([
        true,
        <LoadingProgress val={i} max={count} msg="Removing Cache Keys" key="linter" />,
      ])
    }
    setSelection({})
    setKeys([])
    setRefresh(refresh + 1)
    setLoadingStatus([true, 'Nailed it', true, true])
  }


  return (
    <>
      <div className="flex flex-row gap-2 items-end">
        <StringInput
          placeholder="**"
          label="Key glob"
          valid={true}
          current={glob}
          update={setGlob}
        />
        <button onClick={cacheGlob} className="btn btn-primary" disabled={!glob || glob.length === 0}>
          Search Keys
        </button>
        <button onClick={cacheList} className="btn btn-primary btn-outline">
          <UlIcon />
        </button>
      </div>
      {keys.length > 0 ? (
        <>
          <h5>Search results</h5>
          <button className="btn btn-error mb-2" onClick={removeSelectedEntries} disabled={count < 1}>
            <TrashIcon /> Remove {count} keys
          </button>
          <table className="mdx table">
            <thead>
              <tr>
                <th className="text-base-300 text-base text-left w-8">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-secondary"
                    onClick={toggleAll}
                    checked={keys.length === count}
                  />
                </th>
                <th>Key</th>
              </tr>
            </thead>
            <tbody className="nostripes">
            {keys.map((k) => (
              <tr
                key={k}
                className="hover:cursor-pointer hover:bg-primary hover:bg-opacity-20"
              >
                <td>
                  <input
                    type="checkbox"
                    checked={selection[k] ? true : false}
                    className="checkbox checkbox-primary"
                    onClick={() => toggle(k)}
                  />
                </td>
                <td>
                  <PageLink href={`/tools/cache/${k}`}><code>{k}</code></PageLink>
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </>
      ) : null}
    </>
  )
}
