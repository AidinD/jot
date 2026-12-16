import { ConfirmModal } from './ConfirmModal'
import { confirmQuestion, dismissQuestion, useQuestion } from './askBeforeDelete'

/*
 * Draws the question asked before a delete (askBeforeDelete.ts), in the app's own
 * dialog with Cancel focused: Enter or Space on arrival cancels, Esc cancels, and
 * Delete is a deliberate click or Tab-then-Enter. Rendered once, by App.
 */
export function DeleteQuestion(): JSX.Element | null {
  const question = useQuestion()
  if (question === null) {
    return null
  }
  return (
    <ConfirmModal
      title={question.title}
      message={question.message}
      confirmLabel={question.confirmLabel}
      danger
      onConfirm={confirmQuestion}
      onCancel={dismissQuestion}
    />
  )
}
