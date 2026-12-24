import { expect, it } from 'vitest'
import { historyOf, parseHistories, remembered } from './history'

it('keeps the last 50 per project, each once and the newest last', () => {
  let histories = {}
  for (let at = 0; at < 60; at++) histories = remembered(histories, '/p', { query: `q${at}` })
  histories = remembered(histories, '/p', { query: 'q30', replacement: '' })
  const { query, replacement } = historyOf(histories, '/p')
  expect(query).toHaveLength(50)
  expect(query.at(-1)).toBe('q30')
  expect(query.filter((entry) => entry === 'q30')).toHaveLength(1)
  expect(replacement).toEqual([])
  expect(remembered(histories, '/p', { query: 'q30' })).toBe(histories)
  expect(historyOf(histories, '/other').query).toEqual([])
})

it('reads back only what it wrote', () => {
  const histories = remembered({}, '/p', { query: 'a', include: 'src' })
  expect(parseHistories(JSON.parse(JSON.stringify(histories)))).toEqual(histories)
  expect(parseHistories({ '/p': { query: ['a', 1, ''] }, '/q': 3 })).toEqual({
    '/p': { query: ['a'], replacement: [], include: [], exclude: [] }
  })
  expect(parseHistories(null)).toEqual({})
})
