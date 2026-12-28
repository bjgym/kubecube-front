import { parseLogSample } from '@/domain/logconfig-form'
self.onmessage = ({ data }) => {
  try {
    self.postMessage(parseLogSample(data.state, data.sample, data.unmatched))
  } catch {
    self.postMessage(null)
  }
}
