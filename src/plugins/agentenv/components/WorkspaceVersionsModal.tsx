import { Button, Modal } from 'antd'
import { useMessage } from '@/shell/i18n/messages'
import type { AgentEnvContext } from '../domain/context'
import { WorkspacePanel } from './WorkspacePanel'

export function WorkspaceVersionsModal({
  context,
  envId,
  name,
  open,
  running,
  onClose,
  onChanged,
  onRetryArchive,
}: {
  context: AgentEnvContext
  envId: string
  name: string
  open: boolean
  running?: boolean
  onClose: () => void
  onChanged?: () => void
  onRetryArchive?: () => Promise<boolean | void> | boolean | void
}) {
  const msg = useMessage()
  return (
    <Modal
      open={open}
      title={`${name} · ${msg('工作区版本')}`}
      width={820}
      onCancel={onClose}
      footer={
        <Button autoInsertSpace={false} onClick={onClose}>
          {msg('关闭')}
        </Button>
      }
      destroyOnHidden
    >
      <WorkspacePanel
        context={context}
        envId={envId}
        name={name}
        active={open}
        running={running}
        onChanged={onChanged}
        onRetryArchive={onRetryArchive}
      />
    </Modal>
  )
}
