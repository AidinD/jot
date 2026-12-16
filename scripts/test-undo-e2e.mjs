// Undo after a delete, end to end, in the real app: the built window driven over
// the DevTools protocol, on a scratch data directory.
//
// Never the real board. The app is started with its own JOT_DATA_DIR and its own
// --user-data-dir under the OS temp dir, so it neither reads nor writes the
// installed Jot's todos.json (and does not lose the single-instance lock to it,
// which would quit this run silently and leave the real window to be driven).
// Only the process started here is stopped, by its pid.
//
// Checked, each against todos.json on disk as well as against the screen:
//   - a task is deleted with no question, its image leaves the disk, and the
//     Undo button brings back the task, its subtask, its place and its image;
//   - a list with tasks asks first, says Undo can bring it back, and Ctrl+Z
//     brings back the list and every task in order;
//   - Ctrl+Z inside a text field does not undo a delete; outside one it does;
//   - a delete's toast is replaced by the next, and Undo takes back that one only;
//   - a subtask deleted from the detail panel comes back under its parent;
//   - a delete left alone: the toast is gone after eight seconds, Ctrl+Z then
//     does nothing, and the task is gone from todos.json for good.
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
    { id: 'home', name: 'Homestead', color: '#5fd0a0', createdAt: 2 }
  ],
  tags: [{ id: 'tag-x', name: 'Xray', color: '#ff7a90', description: '', emphasis: null }],
  todos: [
    task('alpha', { categoryId: 'work' }),
    task('bravo', { categoryId: 'work', images: [imagePath], tags: ['tag-x'], priority: 2, pinned: true }),
    task('bravo-sub', { categoryId: 'work', parentId: 'bravo' }),
    task('charlie', { categoryId: 'work' }),
    task('delta', { categoryId: 'home' }),
    task('echo', { categoryId: 'home' })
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
const deleteRow = (text) =>
  evaluate(`
    const row = [...document.querySelectorAll('.todo-text')].find((e) => e.textContent === ${JSON.stringify(text)}).closest('li')
    row.querySelector('button.remove-button').click()
    return true`)
const blur = () => evaluate(`document.activeElement?.blur(); return true`)

try {
  await connect()
  await send('Runtime.enable')
  await waitFor(`document.querySelector('.todo-text') !== null`, 'the board')
  const before = order()

  // --- a task: no question, off disk, back by the button
  ok(fs.existsSync(path.join(dataDir, imagePath)), 'setup: the task has an image on disk')
  await deleteRow('Task bravo')
  await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  ok(await evaluate(`return document.querySelector('.modal') === null`), 'a task is deleted without a question')
  const label = await toast()
  ok(label.includes('Deleted "Task bravo" and 1 subtask') && label.includes('Undo'), `the toast names it, with an Undo button: ${label}`)
  ok(eq(order(), before.filter((id) => !id.startsWith('bravo'))) && !fs.existsSync(path.join(dataDir, imagePath)), 'it is gone from todos.json and its image from the disk')
  await evaluate(`document.querySelector('.undo-button').click(); return true`)
  await waitFor(`[...document.querySelectorAll('.todo-text')].some((e) => e.textContent === 'Task bravo')`, 'the task back')
  await sleep(600)
  ok(eq(order(), before), `back in its place, subtask included, on disk: ${order()}`)
  const bravo = board().todos.find((t) => t.id === 'bravo')
  ok(bravo.priority === 2 && bravo.pinned === true && eq(bravo.tags, ['tag-x']) && eq(bravo.images, [imagePath]) && bravo.categoryId === 'work', 'with its priority, pin, tag, image reference and list')
  ok(fs.existsSync(path.join(dataDir, imagePath)) && fs.readFileSync(path.join(dataDir, imagePath)).equals(PNG), 'and its image back on the disk, byte for byte')
  ok((await toast()) === null, 'the toast is gone once taken')

  // --- Ctrl+Z only outside a text field
  await deleteRow('Task charlie')
  await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  await evaluate(`const field = document.querySelector('input[type="text"], input:not([type]), textarea'); field.focus(); return field === document.activeElement`)
  await ctrlZ()
  await sleep(500)
  ok(!(await hasRow('Task charlie')) && (await toast()) !== null, 'Ctrl+Z inside a text field leaves the delete alone')
  await blur()
  await ctrlZ()
  await waitFor(`[...document.querySelectorAll('.todo-text')].some((e) => e.textContent === 'Task charlie')`, 'Ctrl+Z outside a field')
  await sleep(600)
  ok(eq(order(), before), 'Ctrl+Z outside a field brings it back, in its place')

  // --- the next delete replaces the toast, and Undo takes back that one only
  await deleteRow('Task alpha')
  await waitFor(`document.querySelector('.undo-toast')?.textContent.includes('Task alpha')`, 'the first toast')
  await deleteRow('Task delta')
  await waitFor(`document.querySelector('.undo-toast')?.textContent.includes('Task delta')`, 'the second toast')
  ok(!(await toast()).includes('Task alpha'), 'a new delete replaces the toast')
  await evaluate(`document.querySelector('.undo-button').click(); return true`)
  await sleep(800)
  ok(order().includes('delta') && !order().includes('alpha'), 'Undo brings back the last delete only')
  ok(eq(order(), before.filter((id) => id !== 'alpha')), 'in its place')
  ok((await toast()) === null, 'and nothing else is on offer after it: the earlier delete was let go')

  // --- a list with tasks: asks first, then Ctrl+Z
  await sleep(500)
  await evaluate(`
    const row = [...document.querySelectorAll('.side-row.category')].find((r) => r.textContent.includes('Workbench'))
    row.querySelector('button[title="Delete list"]').click()
    return true`)
  await waitFor(`document.querySelector('.modal') !== null`, 'the question for a list')
  const asked = await evaluate(`return document.querySelector('.modal-message').textContent`)
  ok(/Workbench/.test(asked) && /Undo/.test(asked), `a list with tasks asks first, and says Undo brings them back: ${asked}`)
  await evaluate(`document.querySelector('.modal-btn.danger').click(); return true`)
  await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  const listLabel = await toast()
  ok(/Deleted "Workbench" and 3 tasks/.test(listLabel), `the toast says how much went: ${listLabel}`)
  await sleep(500)
  ok(board().categories.length === 1 && order().every((id) => !['bravo', 'bravo-sub', 'charlie'].includes(id)), 'the list and its tasks are gone from todos.json')
  await blur()
  await ctrlZ()
  await waitFor(`[...document.querySelectorAll('.side-label')].some((e) => e.textContent === 'Workbench')`, 'the list back')
  await sleep(600)
  ok(eq(board().categories.map((c) => c.id), ['work', 'home']), 'the list is back first among the lists')
  ok(eq(order(), before.filter((id) => id !== 'alpha')), `and every one of its tasks, subtask included, in its place: ${order()}`)
  ok(fs.existsSync(path.join(dataDir, imagePath)), 'with its image')

  // --- a subtask, from the detail panel
  await evaluate(`[...document.querySelectorAll('.todo-text')].find((e) => e.textContent === 'Task bravo').click(); return true`)
  await waitFor(`document.querySelector('.subtask-remove') !== null`, 'the subtask in the detail panel')
  await evaluate(`document.querySelector('.subtask-remove').click(); return true`)
  await waitFor(`document.querySelector('.undo-toast')?.textContent.includes('Task bravo-sub')`, 'the subtask toast')
  ok(!order().includes('bravo-sub'), 'a subtask delete is offered back too')
  await evaluate(`document.querySelector('.undo-button').click(); return true`)
  await sleep(800)
  const sub = board().todos.find((t) => t.id === 'bravo-sub')
  ok(sub !== undefined && sub.parentId === 'bravo' && order().indexOf('bravo-sub') === order().indexOf('bravo') + 1, 'the subtask is back under its parent')

  // --- a delete left alone is final
  await evaluate(`document.querySelector('.detail-panel .close-button, .detail-close')?.click(); return true`)
  await deleteRow('Task echo')
  await waitFor(`document.querySelector('.undo-toast') !== null`, 'the undo toast')
  await sleep(UNDO_WAIT_MS)
  ok((await toast()) === null, 'the toast is gone after eight seconds')
  await blur()
  await ctrlZ()
  await sleep(1000)
  ok(!(await hasRow('Task echo')) && !order().includes('echo'), 'Ctrl+Z after that does nothing: the task is gone from the screen and from todos.json')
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
