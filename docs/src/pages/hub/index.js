import React from 'react'
import Layout from '@theme/Layout'
import { H1 } from '@site/src/components/moriohub/entry.js'

export default function Moriohub() {
  return (
    <Layout
      title={`MorioHub`}
      description="Morio provides the plumbing for your observability needs"
    >
      <div className="tailwind">
        <div className="max-w-5xl mx-auto mb-12 px-4">
          <H1>MorioHub</H1>
          <p>We are planning to build a new UI for MorioHub. We have removed the old UI.</p>
        </div>
      </div>
    </Layout>
  )
}

