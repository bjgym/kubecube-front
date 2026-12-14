/**
 * The container detail path.
 *
 * `/control/:workload/:instance/:pod/:container` has four dynamic segments, and
 * the console only has one object level below the workload, so `instance` and
 * `pod` are both the Pod's name. The rewrite wrote the container name into the
 * `pod` slot, so clicking a container fetched a Pod by the container's name and
 * reported a load failure.
 */
export function containerDetailPath(podName: string, containerName: string): string {
  return `/control/pods/${encodeURIComponent(podName)}/${encodeURIComponent(podName)}/${encodeURIComponent(containerName)}`
}

/** The Pod and container a container detail path names. */
export function parseContainerDetailPath(path: string): { podName: string; containerName: string } | null {
  const segments = path.split('?')[0]!.split('/').filter(Boolean)
  if (segments.length !== 5 || segments[0] !== 'control' || segments[1] !== 'pods') return null
  const podName = decodeURIComponent(segments[3]!)
  const containerName = decodeURIComponent(segments[4]!)
  if (!podName || !containerName) return null
  return { podName, containerName }
}
