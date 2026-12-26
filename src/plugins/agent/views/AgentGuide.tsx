import { Button, Steps, Typography } from 'antd'
import { ArrowRight, Plus } from 'lucide-react'
import { useState } from 'react'
import type { ResourceGroup } from '@/types/agent'
import { Panel, PanelBody, SectionTitle } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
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
  const compact = useCompactLayout(820)
  const [expanded, setExpanded] = useState(false)
  if (!groups) return null
  const collapsible = compact && groups.length > 0
  const showSteps = !collapsible || expanded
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
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 grow">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <SectionTitle>使用流程</SectionTitle>
              {collapsible ? (
                <Button type="link" size="small" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                  {expanded ? '收起流程' : '展开流程'}
                </Button>
              ) : null}
            </div>
            <Typography.Text type="secondary">
              {showSteps ? state.summary : `第 ${state.current + 1} / ${steps.length} 步 · ${steps[state.current]?.title}`}
            </Typography.Text>
          </div>
          <Button
            className="!h-auto min-h-8 max-w-full !whitespace-normal"
            type="primary"
            icon={state.action.type === 'create' ? <Plus size={14} /> : <ArrowRight size={14} />}
            onClick={open}
            disabled={state.action.type === 'create' && createDisabled}
            data-test="agent-guide-action"
          >
            {state.action.label}
          </Button>
        </div>
        {showSteps ? (
          <Steps
            className="!mt-3"
            orientation={compact ? 'vertical' : 'horizontal'}
            size="small"
            current={state.current}
            items={steps.map((step) => ({ title: step.title, description: step.description }))}
          />
        ) : null}
      </PanelBody>
    </Panel>
  )
}
