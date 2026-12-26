import { parseLogSample } from '@/domain/logconfig-form'
self.onmessage = ({ data }) => {
  try {
    self.postMessage(parseLogSample(data.state, data.sample))
  } catch {
    self.postMessage('样例解析失败，请检查多行规则。')
  }
}
