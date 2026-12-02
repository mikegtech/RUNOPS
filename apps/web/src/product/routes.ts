export const primaryDestinations = [
  ['overview', 'Overview', 'overview'], ['agents', 'Agents', 'agents'], ['applications', 'Applications', 'apps'],
  ['work', 'Work', 'work'], ['investigations', 'Investigations', 'investigate'], ['observability', 'Observability', 'observe'],
  ['security', 'Security', 'security'], ['knowledge', 'Knowledge', 'book'], ['approvals', 'Approvals', 'approve'],
  ['assistant', 'Assistant', 'assistant'],
] as const

export const destinations = [...primaryDestinations, ['settings', 'Settings', 'settings'], ['connections', 'Connections', 'connect']] as const
export type Destination = typeof destinations[number][0]
export type ProductLocation = { section: Destination; record?: string }
export type ProductMode = 'showcase' | 'operator'
export type Theme = 'light' | 'dark'

export const destinationName = (section: Destination) => destinations.find(([key]) => key === section)![1]
export const isDestination = (value?: string): value is Destination => destinations.some(([key]) => key === value)
export const routePath = (route: ProductLocation) => route.section === 'overview' && !route.record
  ? '/overview' : '/' + route.section + (route.record ? '/' + encodeURIComponent(route.record) : '')
