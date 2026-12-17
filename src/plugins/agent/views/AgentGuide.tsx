import { Button, Steps, Typography } from 'antd'
import { ArrowRight, Plus } from 'lucide-react'
import type { ResourceGroup } from '@/types/agent'
import { Panel, PanelBody, SectionTitle } from '@/shell/components/primitives.tsx'
import { agentGuideState, agentGuideSteps } from '@/domain/agent-guide'

/**
 * The first screen of the agent centre explains the whole flow before asking
 * the operator to know what a resource group, a session and an authorization
 * each are. The current step and its action come from the workspace's actual
 * groups, so the guide is not a static help card.
 */
export function AgentGuide({
  groups,
  onCreateGroup,
  onOpenGroup,
  restricted = false,
  createDisabled = false,
}: {
  groups: ResourceGroup[] | undefined
  onCreateGroup: () => void
  onOpenGroup: (group: ResourceGroup) => void
  /** A namespace-grain workspace shows the three-step readonly flow, not approvals. */
  restricted?: boolean
  /** 全部空间 can list groups but cannot create one until a namespace is chosen. */
  createDisabled?: boolean
}) {
  if (!groups) return null
  const state = agentGuideState(groups, { restricted })
  const steps = agentGuideSteps(restricted)
  const open = () => {
    if (state.action.type === 'create') {
      if (!createDisabled) onCreateGroup()
    } else onOpenGroup(state.action.group)
  }
  return (
    <Panel className="mb-4" data-test="agent-guide">
      <PanelBody>
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <SectionTitle>使用流程</SectionTitle>
            <Typography.Text type="secondary">{state.summary}</Typography.Text>
          </div>
          <Button
            type="primary"
            icon={state.action.type === 'create' ? <Plus size={14} /> : <ArrowRight size={14} />}
            onClick={open}
            disabled={state.action.type === 'create' && createDisabled}
            data-test="agent-guide-action"
          >
            {state.action.label}
          </Button>
        </div>
        <Steps size="small" current={state.current} items={steps.map((step) => ({ title: step.title, description: step.description }))} />
      </PanelBody>
    </Panel>
  )
}
