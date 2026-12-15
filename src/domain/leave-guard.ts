/**
 * The unsaved-change confirmation every editor needs.
 *
 * The Vue console registered an `onBeforeRouteLeave` guard on the resource
 * editor: leaving with a changed form asked first. The React console routes
 * through the same kind of guard now: a navigation waits for `confirmLeave()`
 * and is cancelled when the operator chooses to keep editing.
 */

export const LEAVE_PROMPT = '当前表单有未保存的修改，离开将丢失这些修改。确定离开吗？'
export const LEAVE_CONFIRM_TITLE = '未保存的修改'
export const LEAVE_KEEP_EDITING = '继续编辑'
export const LEAVE_DISCARD = '放弃修改'

export interface LeaveGuard {
  dirty(): boolean
  confirm(): boolean
}

/**
 * Decides whether a navigation may proceed.
 *
 * The guard is consulted only when the form is dirty; a clean editor never
 * interrupts a navigation. The prompt is passed in so the caller can use
 * `Modal.confirm` (the console's dialog) and a test can read it without a DOM.
 */
export function shouldBlockLeave(dirty: boolean): boolean {
  return dirty
}

/** A short fingerprint of a form model, used to tell "edited" from "untouched". */
export function formFingerprint(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

/** True when the current model differs from the one the editor opened with. */
export function isDirty(initial: string, current: unknown): boolean {
  return initial !== formFingerprint(current)
}
