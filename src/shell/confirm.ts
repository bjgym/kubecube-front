import { Modal } from 'antd'
import { LEAVE_CONFIRM_TITLE, LEAVE_DISCARD, LEAVE_KEEP_EDITING, LEAVE_PROMPT } from '@/domain/leave-guard'

/**
 * Asks before a navigation discards unsaved form input.
 *
 * The router's leave guards may return a promise, so the prompt resolves to
 * true only when the operator picks 放弃修改. The browser `confirm()` it
 * replaces carried the page chrome, could not be styled or localized, and was
 * the only prompt in the console that did not use the Ant Design dialog.
 * Closing the dialog (X or Escape) keeps the operator on the form.
 */
export function confirmLeave(): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: LEAVE_CONFIRM_TITLE,
      content: LEAVE_PROMPT,
      okText: LEAVE_DISCARD,
      okButtonProps: { danger: true },
      cancelText: LEAVE_KEEP_EDITING,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
      afterClose: () => resolve(false),
    })
  })
}
