import '@/lib/page-stub'
import { expect, it } from 'vitest'
import { addPicks, isPicked, pickNames, withPick } from './picks'
import type { Pick, Picks } from './picks'

const pick = (place: string, id: string): Pick => ({ place, placeName: place, id, name: `#${id}` })

it('keeps what was picked elsewhere, also under the same number', () => {
  const picks = [pick('web', '1'), pick('api', '1'), pick('web', '2')]
  expect(isPicked(picks, pick('api', '1'))).toBe(true)
  expect(isPicked(picks, pick('api', '2'))).toBe(false)
  expect(withPick(picks, pick('web', '1'), false)).toEqual([pick('api', '1'), pick('web', '2')])
  expect(withPick(picks, pick('web', '2'), true)).toHaveLength(3)
})

it('adds each pick to its own place, the shown ones in the order they are shown, and keeps what failed', async () => {
  const picks: Picks = [pick('web', '3'), pick('api', '1'), pick('web', '1'), pick('api', '2')]
  const added: Array<[string, Array<string>]> = []
  const left = await addPicks(picks, 'web', ['1', '2', '3'], (place, ids) => {
    added.push([place, ids])
    return Promise.resolve(ids.filter((id) => id === '2'))
  })
  expect(added).toEqual([
    ['web', ['1', '3']],
    ['api', ['1', '2']]
  ])
  expect(left).toEqual([pick('api', '2')])
})

it('names the picks, those of another place with it, and shortens a long list', () => {
  const picks = ['1', '2', '3', '4'].map((id) => pick('web', id))
  expect(pickNames([...picks, pick('api', '9')], 'web')).toMatchObject({
    shown: ['#1', '#2', '#3', '#4', 'api #9'],
    more: 0
  })
  expect(pickNames(picks, 'web', 2)).toEqual({ all: ['#1', '#2', '#3', '#4'], shown: ['#1', '#2'], more: 2 })
  expect(pickNames(picks, 'web', 3).more).toBe(0)
  expect(pickNames([{ ...pick('t1', '1'), placeName: '', name: 'ENG-1' }], 't2').shown).toEqual(['ENG-1'])
})
