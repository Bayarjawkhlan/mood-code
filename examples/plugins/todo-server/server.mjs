// A language server speaks JSON-RPC on stdin and stdout. This one marks every TODO as a hint.
// For a real one, start from the vscode-languageserver package.
const documents = new Map()

const send = (message) => {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message })
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

const check = (uri) => {
  const diagnostics = (documents.get(uri) ?? '').split('\n').flatMap((line, number) => {
    const start = line.indexOf('TODO')
    if (start < 0) return []
    const range = { start: { line: number, character: start }, end: { line: number, character: start + 4 } }
    return [{ range, severity: 3, source: 'todo', message: 'Something is left to do here.' }]
  })
  send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } })
}

const handle = ({ id, method, params }) => {
  if (method === 'initialize') return send({ id, result: { capabilities: { textDocumentSync: 1 } } })
  if (method === 'shutdown') return send({ id, result: null })
  if (method === 'exit') return process.exit(0)
  if (method === 'textDocument/didOpen') {
    documents.set(params.textDocument.uri, params.textDocument.text)
    return check(params.textDocument.uri)
  }
  if (method === 'textDocument/didChange') {
    documents.set(params.textDocument.uri, params.contentChanges.at(-1).text)
    return check(params.textDocument.uri)
  }
  if (method === 'textDocument/didClose') return documents.delete(params.textDocument.uri)
  if (id !== undefined && method) send({ id, error: { code: -32601, message: `${method} is not supported` } })
}

let buffer = Buffer.alloc(0)
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  while (true) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end < 0) return
    const length = Number(/content-length: (\d+)/i.exec(buffer.subarray(0, end).toString())?.[1])
    if (buffer.length < end + 4 + length) return
    const body = buffer.subarray(end + 4, end + 4 + length).toString()
    buffer = buffer.subarray(end + 4 + length)
    handle(JSON.parse(body))
  }
})
