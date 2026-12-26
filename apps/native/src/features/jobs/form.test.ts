import type { JobDetail } from '@mood-code/protocol'
import { describe, expect, it, vi } from 'vitest'

import { emptyForm, formOf, jobEdit, jobInput } from './form'

vi.mock('@/lib/pick-images', () => ({
  promptImages: (images: { name: string }[]) => images.map(({ name }) => ({ name }))
}))

const detail = {
  card: { title: 'Fix login', projectId: 'p1', kind: 'code' },
  description: 'Text',
  descriptionTruncated: false,
  recipe: 'auto',
  reviewWanted: true,
  choice: { providerId: 'claude', model: 'opus', effort: null },
  points: [
    { id: 'c1', text: 'Tests pass' },
    { id: 'c2', text: 'Docs changed' }
  ]
} as JobDetail

describe('jobInput', () => {
  it('sends only what was written or picked, so the desktop decides the rest', () => {
    expect(jobInput({ ...emptyForm(null), title: '  Fix login ' })).toEqual({ title: 'Fix login' })
    const form = {
      ...emptyForm('p1'),
      title: 'Fix login',
      text: ' Text ',
      kind: 'research' as const,
      review: false,
      points: [
        { key: '1', text: ' ' },
        { key: '2', text: ' Tests pass ' }
      ]
    }
    expect(jobInput(form)).toEqual({
      title: 'Fix login',
      description: 'Text',
      projectId: 'p1',
      kind: 'research',
      review: false,
      doneWhen: ['Tests pass']
    })
  })
})

describe('jobEdit', () => {
  it('is null when nothing changed', () => {
    expect(jobEdit(formOf(detail), detail)).toBeNull()
  })

  it('sends the whole list of points, new ones without an id', () => {
    const form = formOf(detail)
    const points = [...form.points.slice(1), { key: 'new', text: 'Released' }]
    expect(jobEdit({ ...form, points }, detail)).toEqual({
      points: [{ id: 'c2', text: 'Docs changed' }, { text: 'Released' }]
    })
  })

  it('goes back to the usual model with its own field', () => {
    expect(jobEdit({ ...formOf(detail), choice: null }, detail)).toEqual({ usualChoice: true })
  })

  it('never sends a text that was cut short for the phone', () => {
    const cut = { ...detail, descriptionTruncated: true }
    expect(jobEdit({ ...formOf(cut), text: 'Shorter' }, cut)).toBeNull()
  })
})
