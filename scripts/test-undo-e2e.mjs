// Every delete asks first, and what it deletes can be taken back - end to end, in
// the real app: the built window driven over the DevTools protocol, on a scratch
// data directory.
//
// Never the real board. The app is started with its own JOT_DATA_DIR and its own
// --user-data-dir under the OS temp dir, so it neither reads nor writes the
// installed Jot's todos.json (and does not lose the single-instance lock to it,
// which would quit this run silently and leave the real window to be driven).
// Only the process started here is stopped, by its pid.
//
// For each way to delete - a task in the list, a card on the board, a finished
// task, a subtask in the detail panel, Clear, a tag, an image, a list with tasks
// and an empty one - checked against todos.json on disk as well as the screen:
//   - the question names what goes and, where children go too, how many;
//   - nothing is deleted while it is open, and Cancel has the focus, so Enter
//     cancels and nothing changes; Esc cancels too;
//   - the Delete button deletes.
// And the Undo the toast then offers: the button and Ctrl+Z (outside a text
// field only), the next delete replacing the toast, a delete left alone being
// final after eight seconds.
//
// Run: node scripts/test-undo-e2e.mjs [--skip-build]
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jot-undo-e2e-'))
const dataDir = path.join(scratch, 'data')
const PORT = 9400 + Math.floor(Math.random() * 400)
fs.mkdirSync(dataDir, { recursive: true })

let fails = 0
const ok = (cond, message) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} - ${message}`)
  if (!cond) {
    fails++
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const UNDO_WAIT_MS = 9000

// ---------- the scratch board ----------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const task = (id, extra = {}) => ({
  id, text: `Task ${id}`, status: 'open', description: `About ${id}.`, images: [], categoryId: null, tags: [],
  priority: 0, deadline: null, pinned: false, parentId: null, createdAt: 1000, updatedAt: 1000, completedAt: null, ...extra
})
const imagePath = path.join('jot-images', 'bravo', 'pic.png')
fs.writeFileSync(path.join(dataDir, 'todos.json'), JSON.stringify({
  categories: [
    { id: 'work', name: 'Workbench', color: '#6f9cff', createdAt: 1 },
    { id: 'home', name: 'Homestead', color: '#5fd0a0', createdAt: 2 },
    { id: 'empty', name: 'Vacant', color: '#ffb054', createdAt: 3 }
  ],
  tags: [{ id: 'tag-x', name: 'Xray', color: '#ff7a90', description: '', emphasis: null }],
  todos: [
    task('alpha', { categoryId: 'work' }),
    task('bravo', { categoryId: 'work', images: [imagePath], tags: ['tag-x'], priority: 2, pinned: true }),
    task('bravo-sub', { categoryId: 'work', parentId: 'bravo' }),
    task('charlie', { categoryId: 'work' }),
    task('delta', { categoryId: 'home' }),
    task('echo', { categoryId: 'home' }),
    task('foxtrot', { categoryId: 'home', status: 'done', completedAt: 2000 })
  ]
}))
fs.mkdirSync(path.join(dataDir, 'jot-images', 'bravo'), { recursive: true })
fs.writeFileSync(path.join(dataDir, imagePath), PNG)
const board = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'todos.json'), 'utf-8'))
const order = () => board().todos.map((t) => t.id)

// ---------- start the built app ----------
if (!process.argv.includes('--skip-build')) {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-vite', 'build'], { cwd: root, stdio: 'inherit', shell: true })
}
const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const app = spawn(electron, [root, `--user-data-dir=${path.join(scratch, 'ud')}`, `--remote-debugging-port=${PORT}`], {
  env: { ...process.env, JOT_DATA_DIR: dataDir },
  stdio: 'ignore'
})

let socket = null
let nextId = 1
const waiting = new Map()
async function connect() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
      const main = pages.find((p) => p.type === 'page' && /index\.html/.test(p.url))
      if (main) {
        socket = new WebSocket(main.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => {
          socket.onopen = resolve
          socket.onerror = reject
        })
        socket.onmessage = (event) => {
          const message = JSON.parse(event.data)
          if (message.id !== undefined && waiting.has(message.id)) {
            waiting.get(message.id)(message)
            waiting.delete(message.id)
          }
        }
        return
      }
    } catch {
      // the app is still starting
    }
    await sleep(250)
  }
  throw new Error('the app never offered a window')
}
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = nextId++
    waiting.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true })
  if (reply.result.exceptionDetails) {
    throw new Error(`in the page: ${JSON.stringify(reply.result.exceptionDetails.exception?.description ?? reply.result.exceptionDetails)}`)
  }
  return reply.result.result.value
}
async function waitFor(expression, what, ms = 8000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await evaluate(`return Boolean(${expression})`)) {
      return
    }
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}
const ctrlZ = async () => {
  const key = { windowsVirtualKeyCode: 90, code: 'KeyZ', key: 'z', modifiers: 2 }
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}
const toast = () => evaluate(`return document.querySelector('.undo-toast')?.textContent ?? null`)
const hasRow = (text) => evaluate(`return [...document.querySelectorAll('.todo-text')].some((e) => e.textContent === ${JSON.stringify(text)})`)
const clickRowDelete = (text) =>
  evaluate(`
    const row = [...document.querySelectorAll('.todo-text')].find((e) => e.textContent === ${JSON.stringify(text)}).closest('li')
    row.querySelector('button.remove-button').click()
    return true`)
const enter = async () => {
  const key = { windowsVirtualKeyCode: 13, code: 'Enter', key: 'Enter' }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}
const escape = async () => {
  const key = { windowsVirtualKeyCode: 27, code: 'Escape', key: 'Escape' }
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}
const question = () => evaluate(`return document.querySelector('.confirm-modal')?.textContent ?? null`)
const cancelFocused = () => evaluate(`return document.activeElement?.classList.contains('cancel') === true`)
const confirm = () => evaluate(`document.querySelector('.confirm-modal .modal-btn.danger').click(); return true`)
const gone = () => waitFor(`document.querySelector('.confirm-modal') === null`, 'the question to close')
/**
 * One delete path, all three ways: the question names what goes, Enter on arrival
 * cancels and Esc cancels, and nothing changed; then the Delete button deletes.
 * `open` clicks the path's delete control; `says` is what the question must say;
 * `unchanged` and `changed` are checked against todos.json.
 */
async function checkPath(name, open, says, unchanged, changed) {
  await open()
  await waitFor(`document.querySelector('.confirm-modal') !== null`, `the question for ${name}`)
  const asked = await question()
  ok(says.test(asked), `${name}: asks first, and says what goes: ${asked.replace(/CancelDelete|CancelRemove/, '')}`)
  ok(await cancelFocused(), `${name}: Cancel has the focus`)
  await sleep(300)
  ok(unchanged(), `${name}: nothing is deleted while the question is open`)
  await enter()
  await gone()
  await sleep(500)
  ok(unchanged() && (await toast()) === null, `${name}: Enter cancels and nothing changes`)
  await open()
  await waitFor(`document.querySelector('.confirm-modal') !== null`, `the question for ${name} again`)
  await escape()
  await gone()
  await sleep(300)
  ok(unchanged(), `${name}: Esc cancels`)
  await open()
  await waitFor(`document.querySelector('.confirm-modal') !== null`, `the question for ${name} a third time`)
  await confirm()
  await gone()
  await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  await sleep(500)
  ok(changed(), `${name}: the Delete button deletes`)
}
const undoClick = async () => {
  await evaluate(`document.querySelector('.undo-button').click(); return true`)
  await sleep(800)
}
const blur = () => evaluate(`document.activeElement?.blur(); return true`)

try {
  await connect()
  await send('Runtime.enable')
  await waitFor(`document.querySelector('.todo-text') !== null`, 'the board')
  const before = order()
  const same = () => eq(order(), before)
  const imageAbs = path.join(dataDir, imagePath)
  const selectTask = async (text) => {
    await evaluate(`[...document.querySelectorAll('.todo-text')].find((e) => e.textContent === ${JSON.stringify(text)}).click(); return true`)
    await waitFor(`document.querySelector('.detail-close') !== null`, 'the detail panel')
  }
  const closePanel = () => evaluate(`document.querySelector('.detail-close')?.click(); return true`)
  const openConfirmed = async (open) => {
    await open()
    await waitFor(`document.querySelector('.confirm-modal') !== null`, 'a question')
    await confirm()
    await gone()
    await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  }
  ok(fs.existsSync(imageAbs), 'setup: a task has an image on disk')

  // --- each way to delete asks first; Undo then puts the board back as it was
  await checkPath('a task in the list', () => clickRowDelete('Task charlie'), /Delete "Task charlie"\?/, same, () => !order().includes('charlie'))
  await undoClick()
  ok(same(), 'Undo: back in its place')

  await checkPath('a task with a subtask and an image', () => clickRowDelete('Task bravo'), /Delete "Task bravo" and its 1 subtask and its 1 image\?/, same, () => !order().includes('bravo') && !order().includes('bravo-sub') && !fs.existsSync(imageAbs))
  await undoClick()
  const bravo = board().todos.find((t) => t.id === 'bravo')
  ok(same() && bravo.priority === 2 && bravo.pinned === true && eq(bravo.tags, ['tag-x']) && eq(bravo.images, [imagePath]), 'Undo: the task, its subtask, place, priority, pin, tag and image reference are back')
  ok(fs.existsSync(imageAbs) && fs.readFileSync(imageAbs).equals(PNG), 'Undo: and the image, byte for byte')

  await checkPath('a finished task', () => clickRowDelete('Task foxtrot'), /Delete "Task foxtrot"\?/, same, () => !order().includes('foxtrot'))
  await undoClick()
  ok(same() && board().todos.find((t) => t.id === 'foxtrot').status === 'done', 'Undo: back, still finished')

  await selectTask('Task bravo')
  await waitFor(`document.querySelector('.subtask-remove') !== null`, 'the subtask in the detail panel')
  await checkPath('a subtask in the detail panel', () => evaluate(`document.querySelector('.subtask-remove').click(); return true`), /Delete "Task bravo-sub"\?/, same, () => !order().includes('bravo-sub') && order().includes('bravo'))
  await undoClick()
  const sub = board().todos.find((t) => t.id === 'bravo-sub')
  ok(same() && sub.parentId === 'bravo', 'Undo: the subtask is back under its parent')

  await checkPath('an image', () => evaluate(`document.querySelector('.detail-image-remove').click(); return true`), /Remove this image from "Task bravo"\?/, () => eq(board().todos.find((t) => t.id === 'bravo').images, [imagePath]) && fs.existsSync(imageAbs), () => board().todos.find((t) => t.id === 'bravo').images.length === 0 && !fs.existsSync(imageAbs))
  await undoClick()
  ok(eq(board().todos.find((t) => t.id === 'bravo').images, [imagePath]) && fs.readFileSync(imageAbs).equals(PNG), 'Undo: the image is back, byte for byte')

  await evaluate(`document.querySelector('.detail-manage-tags').click(); return true`)
  await waitFor(`document.querySelector('.tag-delete') !== null`, 'the tag manager')
  await checkPath('a tag', () => evaluate(`document.querySelector('.tag-delete').click(); return true`), /Delete the tag "Xray"\? It comes off 1 task\./, () => board().tags.length === 1, () => board().tags.length === 0 && board().todos.every((t) => !t.tags.includes('tag-x')))
  await undoClick()
  ok(board().tags.length === 1 && eq(board().todos.find((t) => t.id === 'bravo').tags, ['tag-x']), 'Undo: the tag is back, on the task that had it')
  ok(await evaluate(`return document.querySelector('.tag-delete') !== null`), 'the tag manager stayed open through Esc and Cancel')
  await evaluate(`document.querySelector('.detail-manage-tags')?.blur(); return true`)
  await escape()
  await sleep(300)
  await closePanel()

  await checkPath('Clear completed', () => evaluate(`[...document.querySelectorAll('.done-header .link-button')].find((b) => b.textContent.trim() === 'Clear').click(); return true`), /Delete the completed task\?/, same, () => !order().includes('foxtrot'))
  await undoClick()
  ok(same(), 'Undo: the finished task is back')

  await checkPath('a list with tasks', () => evaluate(`[...document.querySelectorAll('.side-row.category')].find((r) => r.textContent.includes('Workbench')).querySelector('button[title="Delete list"]').click(); return true`), /Delete "Workbench" and its 4 tasks\?/, () => board().categories.length === 3 && same(), () => board().categories.length === 2 && ['alpha', 'bravo', 'bravo-sub', 'charlie'].every((id) => !order().includes(id)))
  await blur()
  await ctrlZ()
  await waitFor(`[...document.querySelectorAll('.side-label')].some((e) => e.textContent === 'Workbench')`, 'the list back')
  await sleep(600)
  ok(eq(board().categories.map((c) => c.id), ['work', 'home', 'empty']) && same(), 'Undo with Ctrl+Z: the list first among the lists, every task in its place')

  await checkPath('an empty list', () => evaluate(`[...document.querySelectorAll('.side-row.category')].find((r) => r.textContent.includes('Vacant')).querySelector('button[title="Delete list"]').click(); return true`), /Delete "Vacant"\?/, () => board().categories.length === 3, () => board().categories.length === 2)
  await undoClick()
  ok(board().categories.length === 3, 'Undo: the list is back')

  await evaluate(`[...document.querySelectorAll('.view-toggle-btn')].find((b) => b.textContent.includes('Advanced')).click(); return true`)
  await waitFor(`document.querySelector('.board-card') !== null`, 'the board view')
  await checkPath('a card on the board', () => evaluate(`[...document.querySelectorAll('.board-card')].find((c) => c.querySelector('.board-card-title').textContent === 'Task delta').querySelector('.board-card-remove').click(); return true`), /Delete "Task delta"\?/, same, () => !order().includes('delta'))
  await undoClick()
  ok(same(), 'Undo: the card is back')
  await evaluate(`[...document.querySelectorAll('.view-toggle-btn')].find((b) => b.textContent.includes('Simple')).click(); return true`)
  await waitFor(`document.querySelector('.todo-text') !== null`, 'the list view')

  // --- the Undo that follows: Ctrl+Z only outside a text field
  await openConfirmed(() => clickRowDelete('Task charlie'))
  await evaluate(`const field = document.querySelector('input[type="text"], input:not([type]), textarea'); field.focus(); return field === document.activeElement`)
  await ctrlZ()
  await sleep(500)
  ok(!(await hasRow('Task charlie')) && (await toast()) !== null, 'Ctrl+Z inside a text field leaves the delete alone')
  await blur()
  await ctrlZ()
  await waitFor(`[...document.querySelectorAll('.todo-text')].some((e) => e.textContent === 'Task charlie')`, 'Ctrl+Z outside a field')
  await sleep(600)
  ok(same(), 'Ctrl+Z outside a field brings it back, in its place')

  // --- the next delete replaces the toast, and Undo takes back that one only
  await openConfirmed(() => clickRowDelete('Task alpha'))
  await openConfirmed(() => clickRowDelete('Task delta'))
  ok((await toast()).includes('Task delta') && !(await toast()).includes('Task alpha'), 'a new delete replaces the toast')
  await undoClick()
  ok(order().includes('delta') && !order().includes('alpha'), 'Undo brings back the last delete only')

  // --- a delete left alone is final
  await openConfirmed(() => clickRowDelete('Task echo'))
  await sleep(UNDO_WAIT_MS)
  ok((await toast()) === null, 'the toast is gone after eight seconds')
  await blur()
  await ctrlZ()
  await sleep(1000)
  ok(!(await hasRow('Task echo')) && !order().includes('echo'), 'Ctrl+Z after that does nothing: gone from the screen and from todos.json')
} catch (error) {
  console.log(`FAIL - ${error.message}`)
  fails++
} finally {
  try {
    socket?.close()
  } catch {
    // closing a closed socket
  }
  // The process started here and its children, by pid - never by name, because the
  // installed Jot is an Electron process too.
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {
      // already gone
    }
  } else {
    app.kill()
  }
  await sleep(1500)
  try {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch {
    console.log(`(left the scratch directory behind: ${scratch})`)
  }
}
if (fails > 0) {
  console.log(`\n${fails} failed`)
  process.exit(1)
}
console.log('\nall passed')

function eq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}
