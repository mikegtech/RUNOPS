import { useId } from 'react'

export const sessions = [18, 18, 20, 19, 22, 27, 25, 22, 23, 29, 28, 31, 30, 28, 33, 38, 36, 40, 38, 42, 39, 41, 44, 42]
export const weekSessions = [624, 651, 608, 684, 709, 728, 733]

function line(points: number[][]) {
  return 'M' + points.map(point => point.join(',')).join(' L')
}

export function Spark({ values, color, bars = false }: { values: number[]; color: string; bars?: boolean }) {
  const low = Math.min(...values) - 2
  const high = Math.max(...values) + 2
  const points = values.map((value, index) => [2 + index * 88 / (values.length - 1), 2 + (high - value) * 23 / (high - low)])
  return <svg className="spark" viewBox="0 0 92 28" aria-hidden="true">
    {bars ? points.map(([x, y]) => <rect key={x} x={x - 1} y={y} width="3.4" height={28 - y} rx="1" fill={color} opacity=".62" />)
      : <path d={line(points)} stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />}
  </svg>
}

export function TimeChart({ values, unit, color = 'var(--accent)' }: { values: number[]; unit: string; color?: string }) {
  const low = Math.floor(Math.min(...values) * .91)
  const high = Math.ceil(Math.max(...values) * 1.05)
  const points = values.map((value, index) => [36 + index * 555 / (values.length - 1), 6 + (high - value) * 82 / (high - low || 1)])
  const labels = values.length === 7 ? ['Nov 26', 'Nov 29', 'Dec 02'] : ['11:00', '23:00', '10:00']
  return <svg viewBox="0 0 600 112" role="img" aria-label={`${unit} from ${values[0]} to ${values.at(-1)}.`} preserveAspectRatio="none">
    {[0, .5, 1].map(t => <g key={t}><path d={`M36 ${6 + t * 83}H596`} stroke="var(--line)" strokeDasharray="3 4" />
      <text x="0" y={10 + t * 80} className="chart-label">{+(high - (high - low) * t).toFixed(1)}</text></g>)}
    <path d={`M36 90 L${points.map(point => point.join(',')).join(' L')} L591 90Z`} fill={color} opacity=".08" />
    <path d={line(points)} stroke={color} strokeWidth="2.4" strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke" />
    {labels.map((label, index) => <text key={label} x={[36, 315, 592][index]} y="109"
      textAnchor={(['start', 'middle', 'end'] as const)[index]} className="chart-label">{label}</text>)}
  </svg>
}

function meshPoint(u: number, v: number) {
  const z = 68 * Math.exp(-((u - 12) ** 2 / 29 + (v - 10) ** 2 / 28))
    + 45 * Math.exp(-((u - 24) ** 2 / 28 + (v - 8) ** 2 / 20)) + 13 * Math.sin(u * .33 + v * .25)
  return [Math.round(10 + u * 12 + v * 6.5), Math.round(102 + v * 3.8 - u * .65 - z)]
}

const meshLines = [
  ...Array.from({ length: 26 }, (_, v) => line(Array.from({ length: 36 }, (_, u) => meshPoint(u - 2, v - 2)))),
  ...Array.from({ length: 36 }, (_, u) => line(Array.from({ length: 26 }, (_, v) => meshPoint(u - 2, v - 2)))),
]
const meshNodes = [[4, 13], [8, 4], [12, 10], [17, 16], [23, 8], [25, 17], [30, 6], [5, 21], [19, 3]].map(([u, v]) => meshPoint(u, v))

export function TopologyArt() {
  const id = useId()
  return <svg className="hero-art" viewBox="0 0 505 174" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
    <defs>
      <pattern id={id + '-dots'} width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r=".8" fill="#8fb999" opacity=".36" />
      </pattern>
      <linearGradient id={id + '-fade'}><stop offset="0" stopColor="white" stopOpacity=".04" />
        <stop offset=".25" stopColor="white" stopOpacity=".76" /><stop offset="1" stopColor="white" /></linearGradient>
      <mask id={id + '-mask'}><rect width="505" height="174" fill={`url(#${id}-fade)`} /></mask>
    </defs>
    <g mask={`url(#${id}-mask)`}>
      <rect width="505" height="174" fill={`url(#${id}-dots)`} />
      <g stroke="#9ac699" strokeOpacity=".55" strokeWidth=".8" fill="none">
        {meshLines.map((path, index) => <path key={index} d={path} />)}
      </g>
      {meshNodes.map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="7.5" fill="#c7ed9b" fillOpacity=".11" />
        <circle cx={x} cy={y} r="3.4" fill="#c4e8a2" stroke="#274f35" strokeWidth="1.1" /></g>)}
    </g>
  </svg>
}

const healthColors = ['#43896d', '#d6a047', '#91a098', '#ad6167']
export function FleetHealth({ count, groups }: { count: number; groups: { status: string; value: number }[] }) {
  let offset = 0
  return <div className="healthmain"><div className="donut">
    <svg viewBox="0 0 130 130" aria-hidden="true">
      {groups.map((group, index) => {
        const length = group.value / count * 100
        const dash = Math.max(.5, length - 1.1)
        const position = offset
        offset += length
        return group.value > 0 && <circle key={group.status} cx="65" cy="65" r="52" pathLength="100"
          stroke={healthColors[index]} strokeWidth="12" fill="none" strokeDasharray={`${dash} ${100 - dash}`}
          strokeDashoffset={-position} transform="rotate(-90 65 65)" />
      })}
    </svg><div className="donut-label"><b>{count}</b><small>agents</small></div>
  </div><div className="legend">
    {groups.map((group, index) => group.value > 0 && <div key={group.status}><i className={`dot health-color-${index}`} /><span>{group.status}</span><b>{group.value}</b></div>)}
  </div></div>
}
