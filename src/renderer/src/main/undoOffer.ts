import { useSyncExternalStore } from 'react'
import type { DeleteReceipt } from '@shared/types'
import { jotApi } from '../jotApiClient'
import { ask, clearQuestion, imageQuestion, listQuestion, tagQuestion, taskQuestion, type Question } from './askBeforeDelete'

/*
 * The offer to take a delete back, and the one place every delete goes through.
 *
 * This exists so that a delete clicked by mistake is one click from reversed,
 * and so that "every delete offers Undo" is true by construction rather than by
 * each button remembering to: a button calls `deleteTask(id)`, not
 * `jotApi().removeTodo(id)`, and the offer follows. Nib does the same since
 * 0.25.5, with the same eight seconds, one offer at a time, and the same Ctrl+Z
 * rule (see UndoToast).
 *
 * Every delete here asks first as well (askBeforeDelete.ts) - 1.5.54 put the
 * question back in front of the ones 1.5.53 had made immediate, because the
 * subtask × sitting beside the archive button was too easy to hit. The undo stays
 * as the second line: a question gets answered by habit, so an accident can go
 * through it. What is deleted is gone from disk at once; the main process keeps
 * it in memory until the offer expires (TodoStore.hold), so nothing deleted
 * lingers in the synced folder.
 *
 * One offer at a time, in a module rather than React state, because the buttons
 * that delete sit in five different components and the toast in a sixth.
 */

/** How long a delete can be taken back. The bar under the toast runs for this long. */
export const UNDO_SECONDS = 8

export interface UndoOffer {
  /** Changes with every offer, so a new delete restarts the toast's bar. */
  id: number
  label: string
}

let offer: (UndoOffer & { token: string; onRestored?: () => void }) | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let counter = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

/** Let the current offer go: it is final from here, and the host may drop what it held. */
function letGo(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  const gone = offer
  offer = null
  if (gone !== null) {
    void jotApi().forgetDeleted?.(gone.token)
  }
  emit()
}

/**
 * Offer to take a delete back. Does nothing when the host gave no receipt - a
 * bridge that predates undo - so there is never a button that cannot work.
 */
export function offerUndo(receipt: DeleteReceipt | null | void, onRestored?: () => void): void {
  if (receipt === null || receipt === undefined || typeof jotApi().restoreDeleted !== 'function') {
    return
  }
  // A new delete replaces the offer, and the one it replaces is final.
  letGo()
  counter += 1
  offer = { id: counter, label: receipt.label, token: receipt.token, onRestored }
  timer = setTimeout(letGo, UNDO_SECONDS * 1000)
  emit()
}

/** Take the current delete back, if there is one still on offer. */
export async function undoDelete(): Promise<void> {
  const current = offer
  if (current === null) {
    return
  }
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  offer = null
  emit()
  const restored = (await jotApi().restoreDeleted?.(current.token)) === true
  if (restored) {
    current.onRestored?.()
  } else {
    console.error('[jot] undo: there was nothing left to put back')
  }
}

export function useUndoOffer(): UndoOffer | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => offer
  )
}

/*
 * Every delete below asks first (askBeforeDelete.ts) and, once told yes, deletes and
 * offers it back. The question is built from the board as it is when asked.
 */
async function askThen(
  build: (state: Awaited<ReturnType<ReturnType<typeof jotApi>['getState']>>) => Omit<Question, 'run'> | null,
  run: () => Promise<void>
): Promise<void> {
  const question = build(await jotApi().getState())
  if (question !== null) {
    ask({ ...question, run })
  }
}

/** Ask, then delete a task or subtask (and any subtasks), and offer it back. */
export function deleteTask(id: string): Promise<void> {
  return askThen(
    (state) => taskQuestion(state, id),
    () => jotApi().removeTodo(id).then((receipt) => offerUndo(receipt))
  )
}

/** Ask, then delete a list and every task on it; `onRestored` runs if it is taken back. */
export function deleteList(id: string, onRestored?: () => void): Promise<void> {
  return askThen(
    (state) => listQuestion(state, id),
    () => jotApi().removeCategory(id).then((receipt) => offerUndo(receipt, onRestored))
  )
}

export function deleteTag(id: string): Promise<void> {
  return askThen(
    (state) => tagQuestion(state, id),
    () => jotApi().removeTag(id).then((receipt) => offerUndo(receipt))
  )
}

/** Ask, then clear the finished tasks. */
export function clearFinished(): Promise<void> {
  return askThen(
    (state) => clearQuestion(state),
    () => jotApi().clearCompleted().then((receipt) => offerUndo(receipt))
  )
}

export function deleteImage(todoId: string, imagePath: string): Promise<void> {
  return askThen(
    (state) => imageQuestion(state, todoId),
    () => jotApi().removeImage(todoId, imagePath).then((receipt) => offerUndo(receipt))
  )
}
