// Hooks
import { useState, useEffect, useContext } from 'react'
import { useApi } from 'hooks/use-api.mjs'
// Context
import { ModalContext } from 'context/modal.mjs'
import { LoadingStatusContext } from 'context/loading-status.mjs'
// Components
import { PageWrapper } from 'components/layout/page-wrapper.mjs'
import { ContentWrapper } from 'components/layout/content-wrapper.mjs'
import { ModalWrapper } from 'components/layout/modal-wrapper.mjs'
import { Attr } from 'components/attr.mjs'
import { TimeAgoBrief } from 'components/time.mjs'
import { ReseedIcon } from 'components/icons.mjs'
import { Popout } from 'components/popout.mjs'
import { Highlight } from 'components/highlight.mjs'
import { Echart } from 'components/echarts.mjs'
import { KeyVal } from 'components/keyval.mjs'
import { Tabs, Tab } from 'components/tabs.mjs'

const ReseedPage = (props) => {
  const { api } = useApi()
  const { setModal } = useContext(ModalContext)
  const { setLoadingStatus } = useContext(LoadingStatusContext)

  const [loadReport, setLoadReport] = useState(0)
  const [report, setReport] = useState(false)

  useEffect(() => {
    console.log('load report please')
    loadReportData(api, setReport)
  }, [api, loadReport])

  const reseed = async () => {
    setLoadingStatus([true, 'Reseeding Morio, this will take a while'])
    const result = await api.reseed()
    if (result[1] !== 204) return setLoadingStatus([true, `Unable to reseed Morio`, true, false])
    else {
      setLoadingStatus([true, 'Reseed initialized', true, true])
      setLoadReport(Date.now())
    }
  }

  return (
    <PageWrapper {...props}>
      <ContentWrapper {...props} Icon={ReseedIcon} title={props.title}>
        <SeedReport report={report} setModal={setModal} />
        <h2>Reseed Morio?</h2>
        <p>Click the button below to trigger a reseed of Morio</p>
        <button className="btn btn-primary" onClick={reseed}>
          Reseed Morio Now
        </button>
      </ContentWrapper>
    </PageWrapper>
  )
}

export default ReseedPage

export const getStaticProps = () => ({
  props: {
    title: 'Seeding Morio',
    page: ['actions', 'reseed'],
  },
})

async function loadReportData(api, setData, key = '.internal.morio.reports.seeded_content') {
  const [body, status] = await api.kvRead(key)
  if (status === 200) setData(body.value)
  else setData(false)
}

const SeedReport = ({ report = false, setModal }) => {
  const [show, setShow] = useState(false)

  return report ? (
    <>
      <Popout note compact>
        <div className="flex flex-row items-center justify-between w-full gap-8 grow">
          <div>
            Morio was last seeded <TimeAgoBrief time={report.completed} />
          </div>
          <button className="btn btn-primary btn-outline btn-sm" onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Show'} report
          </button>
        </div>
      </Popout>
      {show ? <SeedReportData {...{ report, setModal }} /> : null}
    </>
  ) : (
    <p>No seed report available. It seems Morio was never seeded.</p>
  )
}

const SeedReportData = ({ report, setModal }) => (
  <>
    <h2>Morio Seed Report</h2>
    <div className="flex flex-row gap-1 items-center">
      <KeyVal k="Took" val={`${report.took}ms`} />
      <KeyVal k="Completed" val={<TimeAgoBrief time={report.completed} />} />
    </div>
    <Tabs tabs="Morio Modules, Stream Processors, Sigma Rules, Data Visualisations">
      <Tab key="Morio Modules">
        {report.data?.modules ? (
          <SeedReportModulesData data={report.data.modules} {...{ setModal }} />
        ) : (
          <p>No Morio Modules seeded</p>
        )}
      </Tab>
      <Tab key="Stream Processors">
        {report.data?.processors ? (
          <SeedReportProcessorData data={report.data.processors} {...{ setModal }} />
        ) : (
          <p>No Stream Processors seeded</p>
        )}
      </Tab>
      <Tab key="Sigma Rules">
        {report.data?.sigma ? (
          <SeedReportSigmaData data={report.data.sigma} {...{ setModal }} />
        ) : (
          <p>No Sigma rules seeded</p>
        )}
      </Tab>
      <Tab key="Data Visualisations">
        {report.data?.charts ? (
          <SeedReportChartData data={report.data.charts} {...{ setModal }} />
        ) : (
          <p>No Data Visualisations seeded</p>
        )}
      </Tab>
    </Tabs>
  </>
)
const SeedReportModulesData = ({ data, setModal }) =>
  data.data?.disabled ? (
    <Popout note compact>
      The configuration does not include a seed repository for <b>Morio Modules</b>
    </Popout>
  ) : (
    <>
      <ModulesChart data={data} />
      <ul className="list list-inside ml-4 flex flex-col gap-1">
        <li className="flex flex-row gap-1 items-center">
          <b>Morio Modules:</b>
          <KeyVal k="Modules" val={data.counters.modules ?? 0} />
          <KeyVal k="Module Vars" val={data.counters.modvars_loaded ?? 0} />
          <KeyVal k="Module Files" val={data.counters.modfiles_loaded ?? 0} />
        </li>
        <Feedback data={data} />
      </ul>
      <ShowData {...{ data, setModal }} />
    </>
  )

const SeedReportProcessorData = ({ data, setModal }) => (
  <>
    <ProcessorChart data={data} />
    <ul className="list list-inside ml-4 flex flex-col gap-1">
      <li className="flex flex-row gap-1 items-center">
        <b>Stream Processors:</b>
        <KeyVal k="Valid" val={data.counters.valid ?? 0} color="success" />
        <KeyVal k="Invalid" val={data.counters.invalid ?? 0} color="error" />
        <KeyVal k="Total" val={data.counters.processors ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center pl-4">
        <b>Valid:</b>
        {data.sets.repos.map((repo, i) => (
          <KeyVal key={i} k={repo} val={data.counters[`repo_${repo}_valid`] ?? 0} color="success" />
        ))}
      </li>
      <li className="flex flex-row gap-1 items-center pl-4">
        <b>Invalid:</b>
        {data.sets.repos.map((repo, i) => (
          <KeyVal key={i} k={repo} val={data.counters[`repo_${repo}_invalid`] ?? 0} color="error" />
        ))}
      </li>
      <li className="flex flex-row gap-3 items-center">
        <b>Files:</b>
        {data.sets.repos.map((repo, i) => (
          <KeyVal key={i} k={repo} val={data.counters[`repo_${repo}_files`] ?? 0} />
        ))}
      </li>
      <Feedback data={data} />
    </ul>
    <ShowData {...{ data, setModal }} />
  </>
)

const SeedReportSigmaData = ({ data, setModal }) => (
  <>
    <RulesChart data={data} />
    <ul className="list list-inside ml-4 flex flex-col gap-1">
      <li className="flex flex-row gap-1 items-center">
        <b>Sigma rules:</b>
        <KeyVal k="seeded" val={data.counters.rules_count ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center pl-4">
        <b>Out of scope:</b>
        <KeyVal k="modules" val={data.counters.module_out_of_scope ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center pl-4">
        <b>Unsupported:</b>
        <KeyVal k="no subscription" val={data.counters.no_subscription_data ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center pl-4">
        <b>Compiled</b>:&nbsp;
        <KeyVal k="rules" val={data.counters.rules_compiled ?? 0} color="success" />
      </li>
      {data.counters.rules_not_compiled > 0 ? (
        <li className="flex flex-row gap-1 items-center pl-4">
          <b>Compilation failed:</b>
          <KeyVal k="rules" val={data.counters.rules_not_compiled ?? 0} color="error" />
        </li>
      ) : null}
      <li className="flex flex-row gap-1 items-center">
        <b>
          Sigma Fields ⇒ Morio <Attr title="Elastic Common Schema">ECS</Attr> Fields:
        </b>
        <KeyVal k="files" val={data.counters.field_files ?? 0} />
        <KeyVal k="blocks" val={data.counters.field_blocks ?? 0} />
        <KeyVal k="includes" val={data.counters.field_includes ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center">
        <b>
          Sigma Logsource ⇒ <Attr title="Morio Stream Processor Subscription">Morio SPS</Attr>:
        </b>
        <KeyVal k="files" val={data.counters.subs_files ?? 0} />
        <KeyVal k="blocks" val={data.counters.subs_blocks ?? 0} />
      </li>
      <li className="flex flex-row gap-1 items-center">
        <b>Sigma Detections ⇒ Morio Stream Processors:</b>
        <KeyVal k="files" val={data.counters.rules_files ?? 0} />
        <KeyVal k="rules" val={data.counters.rules_count ?? 0} />
      </li>
      <Feedback data={data} />
    </ul>
    <ShowData {...{ data, setModal }} />
  </>
)

const SeedReportChartData = ({ data, setModal }) =>
  data.data?.disabled ? (
    <Popout note compact>
      The configuration does not include a seed repository for <b>Data Visualisations</b>
    </Popout>
  ) : (
    <>
      <ChartsChart data={data} />
      <ul className="list list-inside ml-4 flex flex-col gap-1">
        <li className="flex flex-row gap-1 items-center">
          <b>Data Visualisations:</b>
          <KeyVal k="Modules" val={data.counters.modules ?? 0} />
          <KeyVal k="Metricsets" val={data.counters.metricsets ?? 0} />
        </li>
        <Feedback data={data} />
      </ul>
      <ShowData {...{ data, setModal }} />
    </>
  )

const ShowData = ({ data, setModal }) => (
  <button
    className="btn btn-primary btn-outline btn-sm ml-4 mt-4"
    onClick={() =>
      setModal(
        <ModalWrapper>
          <Highlight language="json">{JSON.stringify(data, null, 2)}</Highlight>
        </ModalWrapper>
      )
    }
  >
    Show data
  </button>
)

const asString = (val) => (typeof val === 'string' ? val : JSON.stringify(val, null, 2))

const Feedback = ({ data }) => (
  <>
    {data.feedback.error.length > 0 ? (
      <li className="">
        <b>Errors:</b>
        <ul className="list list-disc list-inside ml-4 flex flex-col gap-1">
          {data.feedback.error.map((error, i) => (
            <li key={i}>{asString(error)}</li>
          ))}
        </ul>
      </li>
    ) : null}
    {data.feedback.warn.length > 0 ? (
      <li className="">
        <b>Warnings:</b>
        <ul className="list list-disc list-inside ml-4 flex flex-col gap-1">
          {data.feedback.warn.map((warning, i) => (
            <li key={i}>{asString(warning)}</li>
          ))}
        </ul>
      </li>
    ) : null}
    {data.feedback.info.length > 0 ? (
      <li className="">
        <b>Info:</b>
        <ul className="list list-disc list-inside ml-4 flex flex-col gap-1">
          {data.feedback.info.map((info, i) => (
            <li key={i}>{asString(info)}</li>
          ))}
        </ul>
      </li>
    ) : null}
  </>
)

const colors = {
  cc: { itemStyle: { color: 'currentColor' } },
  neutral: { itemStyle: { color: '#023047' } },
  primary: { itemStyle: { color: '#1b88a2' } },
  secondary: { itemStyle: { color: '#14b8a6' } },
  green: { itemStyle: { color: '#16a34a' } },
  orange: { itemStyle: { color: '#f97316' } },
  red: { itemStyle: { color: '#dc2626' } },
  yellow: { itemStyle: { color: '#ffb703' } },
  grey: { itemStyle: { color: '#64748b' } },
}

const ModulesChart = ({ data }) => (
  <Echart
    option={{
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
      },
      legend: {},
      xAxis: { type: 'value' },
      yAxis: { type: 'category' },
      series: [
        {
          name: 'Files',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          ...colors.cc,
          data: [data.counters.files],
        },
        {
          name: 'Module Files',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.modfiles_loaded],
        },
        {
          name: 'Module Vars',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.modvars_loaded],
        },
        {
          name: 'Modules',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.modules],
        },
        ...data.sets.repos.map((repo) => ({
          name: `Modules@${repo}`,
          type: 'bar',
          stack: 'repos',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters[`repo_${repo}_modules`] || 0],
        })),
      ],
    }}
  />
)

const ProcessorChart = ({ data }) => (
  <Echart
    option={{
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
      },
      legend: {},
      xAxis: { type: 'value' },
      yAxis: { type: 'category' },
      series: [
        {
          name: 'Files',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          ...colors.cc,
          data: [data.counters.files || 0],
        },
        ...data.sets.repos.map((repo) => ({
          name: `Files@${repo}`,
          type: 'bar',
          stack: 'repos',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters[`repo_${repo}_files`] || 0],
        })),
        {
          name: 'Stream Processors',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.processors || 0],
        },
        {
          name: 'Valid Stream Processors',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          stack: 'validornot',
          ...colors.green,
          data: [data.counters.valid || 0],
        },
        {
          name: 'Invalid Stream Processors',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          stack: 'validornot',
          ...colors.orange,
          data: [data.counters.invalid || 0],
        },
        ...data.sets.repos.map((repo) => ({
          name: `Valid@${repo}`,
          type: 'bar',
          stack: 'valid',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters[`repo_${repo}_valid`] || 0],
        })),
        ...data.sets.repos.map((repo) => ({
          name: `Invalid@${repo}`,
          type: 'bar',
          stack: 'valid',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters[`repo_${repo}_invalid`] || 0],
        })),
      ],
    }}
  />
)

const RulesChart = ({ data }) => (
  <Echart
    option={{
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
      },
      legend: {},
      xAxis: { type: 'value' },
      yAxis: { type: 'category' },
      series: [
        {
          name: 'Files',
          type: 'bar',
          stack: 'files',
          label: { show: true },
          emphasis: { focus: 'series' },
          itemStyle: { color: 'currentColor' },
          data: [data.counters.rules_files],
        },
        {
          name: 'Rules',
          type: 'bar',
          stack: 'count',
          label: { show: true },
          emphasis: { focus: 'series' },
          itemStyle: { color: '#1b88a2' },
          data: [data.counters.rules_count],
        },
        {
          name: 'Compiled',
          type: 'bar',
          stack: 'total',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.rules_compiled],
          itemStyle: { color: 'oklch(.627 .194 149.214)' },
        },
        {
          name: 'Out of scope',
          type: 'bar',
          stack: 'total',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.module_out_of_scope],
          itemStyle: { color: 'oklch(.556 0 0)' },
        },
        {
          name: 'No Subscription Data',
          type: 'bar',
          stack: 'total',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.no_subscription_data],
          itemStyle: { color: 'oklch(.705 .213 47.604)' },
        },
        {
          name: 'Errors',
          type: 'bar',
          stack: 'total',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.rules_not_compiled || 0],
          itemStyle: { color: 'oklch(.577 .245 27.325)' },
        },
      ],
    }}
  />
)

const ChartsChart = ({ data }) => (
  <Echart
    option={{
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
      },
      legend: {},
      xAxis: { type: 'value' },
      yAxis: { type: 'category' },
      series: [
        {
          name: 'Files',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          ...colors.cc,
          data: [data.counters.files],
        },
        ...data.sets.repos.map((repo) => ({
          name: `Modules@${repo}`,
          type: 'bar',
          stack: 'repos',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters[`repo_${repo}_files`] || 0],
        })),
        {
          name: 'Modules',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.modules],
        },
        {
          name: 'Metricsets',
          type: 'bar',
          label: { show: true },
          emphasis: { focus: 'series' },
          data: [data.counters.metricsets],
        },
      ],
    }}
  />
)
