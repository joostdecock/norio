import * as echarts from 'echarts'
import ReactECharts from 'echarts-for-react'
import { useState, useRef } from 'react'

export const chartGradient = (color = '1b88a2') => {
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: `${color}dd` },
    { offset: 1, color: `${color}76` },
  ])
}

/*
 * Helper object for styling an axis in Echarts
 */
const axisStyle = {
  axisLine: { show: true, lineStyle: { color: 'currentColor' } },
  axisTick: { show: true, lineStyle: { color: 'currentColor' } },
  axisLabel: { show: true, lineStyle: { color: 'currentColor' } },
}

/*
 * GAR theme (green, amber, red: for status graphs)
 */
echarts.registerTheme('gar', {
  color: [
    'var(--fallback-su,oklch(var(--su)))',
    'var(--fallback-wa,oklch(var(--wa)))',
    'var(--fallback-er,oklch(var(--er)))',
  ],
  backgroundColor: 'transparent',
  title: {
    textStyle: { color: 'currentColor' },
    subtextStyle: { color: 'currentColor' },
  },
  categoryAxis: axisStyle,
  valueAxis: axisStyle,
  logAxis: axisStyle,
  timeAxis: axisStyle,
  legend: {
    textStyle: { color: 'currentColor' },
  },
})

/*
 * MORIO theme (branded graphs)
 * Probably can use some TLC from a designer
 * Note: You cannot use CSS vars here, it will break the graph on hover
 */
echarts.registerTheme('morio', {
  color: [
    '#1B88A2',
    '#14B8A6',
    '#EAB308',
    '#0EA5E9',
    '#EC4899',
    '#10B981',
    '#8ECAE6',
    '#6366F1',
    '#666',
  ],
  backgroundColor: 'transparent',
  title: {
    textStyle: { color: 'currentColor' },
    subtextStyle: { color: 'currentColor' },
  },
  categoryAxis: axisStyle,
  valueAxis: axisStyle,
  logAxis: axisStyle,
  timeAxis: axisStyle,
  legend: {
    textStyle: { color: 'currentColor' },
  },
})

export const Echart = (props) => {
  const [isolated, setIsolated] = useState(null)
  const chartRef = useRef(null)
  const { option = false, theme = 'morio' } = props
  if (option === false) return null

  const onEvents = {
    legendselectchanged: (params) => {
      const allNames = option.series.map((s) => s.name)
      const selected = {}
      let newIsolated = null

      if (isolated === params.name) {
        // If we click the same series again, reset the isolation
        allNames.forEach((name) => (selected[name] = true))
      } else {
        // Isolate series
        newIsolated = params.name
        allNames.forEach((name) => (selected[name] = name === params.name))
      }

      // Give it an area style
      const updatedSeries = option.series.map((s) => {
        if (s.name === newIsolated) s.areaStyle = { opacity: 0.2, color: chartGradient('#1b88a2') }
        else delete s.areaStyle

        return s
      })

      setIsolated(newIsolated)
      chartRef.current.getEchartsInstance().setOption({
        legend: { selected },
        series: updatedSeries,
        title: {
          ...option.title,
          text: newIsolated ? `${option.title.text} [${params.name}]` : option.title.text,
        },
      })
    },
    click: (params) => {
      if (params.componentType === 'series') {
        chartRef.current.getEchartsInstance().dispatchAction({
          type: 'legendToggleSelect',
          name: params.seriesName,
        })
      }
    },
  }

  return (
    <ReactECharts
      ref={chartRef}
      option={option}
      theme={theme}
      style={{ height: 450 }}
      notMerge={true}
      opts={{ renderer: 'svg' }}
      onEvents={onEvents}
    />
  )
}
