const list = document.getElementById('list')
const message = document.getElementById('message')

const row = (found) => {
  const item = document.createElement('li')
  const button = document.createElement('button')
  const place = document.createElement('small')
  button.type = 'button'
  // textContent, never innerHTML: the text comes from files in the project.
  button.textContent = found.text.trim()
  place.textContent = `${found.path}:${found.line}`
  button.append(place)
  button.addEventListener('click', () => mood.openFile(found.path, found.line))
  item.append(button)
  return item
}

const refresh = async () => {
  try {
    const found = await mood.files.search('TODO', { matchCase: true, limit: 200 })
    list.replaceChildren(...found.map(row))
    message.textContent = found.length === 0 ? 'No TODO comments in this project.' : ''
    await mood.status.set('count', `${found.length} todos`)
  } catch (error) {
    list.replaceChildren()
    message.textContent = error.message
  }
}

document.getElementById('refresh').addEventListener('click', () => void refresh())
mood.on('context', () => void refresh())
void refresh()
