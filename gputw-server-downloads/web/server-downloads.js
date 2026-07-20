import { app } from '../../scripts/app.js'
import { api } from '../../scripts/api.js'

const PREFIX = '[gputw-server-downloads]'
let inFlight = false

function notify(detail, severity = 'info') {
  try {
    if (app.extensionManager?.toast?.add) {
      app.extensionManager.toast.add({ severity, summary: 'Server-side model download', detail, life: 9000 })
      return
    }
  } catch (_) { /* use the DOM fallback */ }

  const message = document.createElement('div')
  message.textContent = detail
  Object.assign(message.style, {
    position: 'fixed', right: '20px', bottom: '20px', zIndex: 99999,
    maxWidth: '420px', padding: '12px 16px', borderRadius: '6px', color: '#fff',
    font: '13px system-ui, sans-serif', background: severity === 'error' ? '#7f1d1d' : '#1e3a8a',
    boxShadow: '0 4px 12px rgba(0, 0, 0, .3)',
  })
  document.body.appendChild(message)
  window.setTimeout(() => message.remove(), 9000)
}

function collectWorkflowModels() {
  const models = []
  const seen = new Set()
  const visitNode = (node) => {
    for (const model of node?.properties?.models ?? []) {
      if (!model?.name || !model?.url || !model?.directory) continue
      const key = `${model.directory}/${model.name}`
      if (seen.has(key)) continue
      seen.add(key)
      models.push({ name: model.name, url: model.url, directory: model.directory })
    }
  }
  const visitGraph = (graph) => {
    for (const node of graph?._nodes ?? graph?.nodes ?? []) {
      visitNode(node)
      if (node.subgraph) visitGraph(node.subgraph)
    }
  }
  visitGraph(app.graph)
  if (app.graph?.rootGraph && app.graph.rootGraph !== app.graph) visitGraph(app.graph.rootGraph)
  return models
}

function isMissingModelDownload(target) {
  const control = target?.closest?.('button, a')
  if (!control) return false
  const text = (control.textContent ?? '').trim().toLowerCase()
  if (!['download', 'download all', 'download available'].some((label) => text === label || text.startsWith(`${label} (`))) return false

  let parent = control
  for (let depth = 0; depth < 6 && parent; depth += 1, parent = parent.parentElement) {
    const content = parent.textContent ?? ''
    if (content.length < 5000 && /missing models/i.test(content)) return true
  }
  return false
}

function modelForControl(target, models) {
  const control = target?.closest?.('button, a')
  const row = control?.closest?.('[data-model-name], [data-name], [role="row"]')
  const dataName = row?.dataset?.modelName || row?.dataset?.name
  if (dataName) return models.find((model) => model.name === dataName) ?? null

  // The native dialog does not expose stable data attributes on every
  // frontend version. Search only small enclosing elements so a row-level
  // Download button cannot accidentally match the complete dialog.
  for (let element = control; element && element.textContent?.length < 700; element = element.parentElement) {
    const match = models.find((model) => element.textContent.includes(model.name))
    if (match) return match
  }
  return null
}

async function queue(models) {
  const response = await api.fetchApi('/v2/manager/queue/batch', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ install_model: models }),
  })
  if (!response.ok) throw new Error(`Manager queue returned HTTP ${response.status}`)
  const start = await api.fetchApi('/v2/manager/queue/start', { method: 'POST' })
  if (!start.ok) throw new Error(`Manager queue start returned HTTP ${start.status}`)
}

async function intercept(event) {
  if (event.button !== undefined && event.button !== 0) return
  if (inFlight || !isMissingModelDownload(event.target)) return
  const workflowModels = collectWorkflowModels()
  const singleModel = modelForControl(event.target, workflowModels)
  const models = singleModel ? [singleModel] : workflowModels
  if (!models.length) {
    event.preventDefault()
    event.stopImmediatePropagation()
    notify('This workflow does not publish usable model URLs. Use GPUtw Vault → Download model from URL instead.', 'error')
    return
  }

  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
  inFlight = true
  notify(`Queueing ${models.length} model${models.length === 1 ? '' : 's'} to your /vault — not your browser…`)
  try {
    await queue(models)
    notify(`Server-side download started for ${models.length} model${models.length === 1 ? '' : 's'}. Check Manager for progress.`, 'success')
  } catch (error) {
    console.error(PREFIX, error)
    notify(`Could not queue the server-side download: ${error.message}. Use GPUtw Vault → Download model from URL instead.`, 'error')
  } finally {
    inFlight = false
  }
}

app.registerExtension({
  name: 'gputw.server-downloads',
  init() {
    document.addEventListener('click', intercept, { capture: true })
    console.info(`${PREFIX} native missing-model downloads are server-side`)
  },
})
