import orderBy from 'lodash/orderBy.js'
// Hooks
import { useState, useEffect } from 'react'
import { useApi } from 'hooks/use-api.mjs'
// Components
import { PageWrapper } from 'components/layout/page-wrapper.mjs'
import { ContentWrapper } from 'components/layout/content-wrapper.mjs'
import { KeyIcon, TrashIcon } from 'components/icons.mjs'
import { Highlight } from 'components/highlight.mjs'
import { TimeAgo } from 'components/time.mjs'
import { Popout } from 'components/popout.mjs'

const CacheKeyPage = (props) => (
  <PageWrapper {...props}>
    <ContentWrapper {...props} Icon={KeyIcon} title={props.title}>
      <div className="max-w-4xl">
        <CacheKey k={props.k} />
      </div>
    </ContentWrapper>
  </PageWrapper>
)

export default CacheKeyPage

export const getStaticProps = ({ params }) => ({
  props: {
    title: 'Cache Key',
    page: ['tools', 'cache', ...(Array.isArray(params.key) ? params.key : [params.key])],
    k: params.key,
  },
})

export const getStaticPaths = () => ({
  paths: [],
  fallback: 'blocking',
})


export const CacheKey = ({ k = '' }) => {
  /*
   * State
   */
  const key = k
  const [val, setVal] = useState('')
  const [err, setErr] = useState()
  const [refresh, setRefresh] = useState(1)

  /*
   * We'll need the API
   */
  const { api } = useApi()

  useEffect(() => {
    loadCacheKey(key, api, (value) => setVal(formatCacheKey(value)), setErr)
  }, [api, key, refresh])

  // Helper to delete this key
  const removeKey = async () => {
    await api.deleteCacheKey(key)
    setRefresh(refresh + 1)
  }
  if (err) {
    if (err.status === 404) return (
      <Popout note>
        <h4>There is no such key in the cache</h4>
        <p>The cache key <code>{key}</code> does not (or no longer) exist.</p>
      </Popout>
    )

    else return (
      <Popout warning>
        <h4>Oops, an error occured</h4>
        <Highlight language="json">{JSON.stringify(err, null, 2)}</Highlight>
      </Popout>
    )
  }

  return val ? (
    <>
      <h2>About</h2>
      <AboutCacheKey k={key} val={val} />
      <p>
        <button className="btn btn-error mb-2" onClick={removeKey}>
          <TrashIcon /> Remove this key
        </button>
      </p>
      <h2>Data</h2>
      <Highlight language="json">{JSON.stringify(val, null ,2)}</Highlight>
    </>
  ) : <p>One moment...</p>
}

const AboutCacheKey = ({ k, val }) => {
  const info = [<span key={1}>Cache key <code>{k}</code> </span>]
  if (typeof val === 'string') info.push(<span key={2}>holds a <b>string</b> of <b>{val.length} characters</b>.</span>)
  else if (typeof val === 'number') info.push(<span key={2}>holds a <b>number</b> of <b>{val.length} characters</b>.</span>)
  else if (typeof val === 'boolean') info.push(<span key={2}>holds a <b>boolean</b> with value <b>{val ? 'true' : 'false'}</b>.</span>)
  else if (typeof val === 'object') {
    if (Array.isArray(val)) {
      info.push(<span key={2}>holds an <b>array</b> with <b>{val.length} entries</b>.</span>)
      let mostRecent = false
      if (val[0].time) mostRecent = orderBy(val, 'time', 'DESC')[0].time
      else if (val[0].timestamp) mostRecent = orderBy(val, 'timestamp', 'DESC')[0].timestamp
      if (mostRecent) info.push(
        <br key="br"/>,
        <span key={3}>The most recent entry was <TimeAgo iso={new Date(mostRecent).toISOString()} />.</span>
      )
    }
    else info.push(<span key={2}>holds an <b>object</b> with <b>{Object.keys(val).length} properties</b>.</span>)
  }

  return info
}

async function loadCacheKey(key, api, setVal, setErr) {
  let result
  try {
    result = await api.getCacheKey(key)
  }
  catch (err) {
    console.log(err)
  }

  if (result[0].value) return setVal(result[0].value)
  if (result[0] && result[1] && result[1] !== 200) return setErr(result[0])

  return setErr(true)
}

function formatCacheKey (val) {
  const newVal = []
  let ok = false
  if (Array.isArray(val)) {
    try {
      for (const v of val) newVal.push(JSON.parse(v))
      ok = true
    }
    catch(err) {
      console.log(err)
    }
  }

  return ok ? newVal : val
}

