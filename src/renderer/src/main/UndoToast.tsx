import { useEffect } from 'react'
import { UNDO_SECONDS, undoDelete, useUndoOffer } from './undoOffer'

/*
 * The line that offers to take a delete back: what was deleted, an Undo button,
 * and Ctrl+Z - for UNDO_SECONDS, then it is gone and so is the thing.
 *
 * This exists so that a delete clicked by mistake is one click from reversed;
 * see undoOffer.ts for why an undo rather than another confirmation.
 *
 * Ctrl+Z only when the keyboard is not in something editable. In a text field it
 * is the field's own undo, and taking it from a sentence being typed - to bring a
 * task back instead - would be the wrong surprise. The button works from anywhere.
 */

function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

export function UndoToast(): JSX.Element | null {
  const offer = useUndoOffer()
  const offered = offer !== null

  useEffect(() => {
    if (!offered) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z' && !typingInto(event.target)) {
        event.preventDefault()
        void undoDelete()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [offered])

  if (offer === null) {
    return null
  }
  return (
    <div className="undo-toast" role="status" key={offer.id}>
      <span className="undo-label">{offer.label}</span>
      <button type="button" className="undo-button" onClick={() => void undoDelete()} title="Ctrl+Z">
        Undo
      </button>
      <span className="undo-bar" style={{ animationDuration: `${UNDO_SECONDS}s` }} />
    </div>
  )
}
