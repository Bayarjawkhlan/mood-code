import { describe, expect, it } from 'vitest'

import { listInputs, listRows } from './list'

describe('listInputs', () => {
  const rows = listRows([
    { title: 'Dark mode', description: 'For the settings', doneWhen: ['The tests pass'] },
    { title: 'Faster search', description: '', doneWhen: [] },
    { title: 'Not this one', description: '', doneWhen: [] }
  ])

  it('sends the ticked rows with their new titles, and no empty fields', () => {
    const [first, second, third] = rows
    if (!first || !second || !third) throw new Error('three rows expected')
    expect(
      listInputs([first, { ...second, title: ' Search under 50 ms ' }, { ...third, picked: false }], 'p1')
    ).toEqual([
      { title: 'Dark mode', description: 'For the settings', projectId: 'p1', doneWhen: ['The tests pass'] },
      { title: 'Search under 50 ms', projectId: 'p1' }
    ])
  })

  it('leaves out a row without a title', () => {
    expect(
      listInputs(
        rows.slice(0, 1).map((row) => ({ ...row, title: '  ' })),
        null
      )
    ).toEqual([])
  })
})
