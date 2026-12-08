import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PAIR_LINK_PREFIX, decodePairLink, encodePairLink } from '../client/index.ts'
import type { PairLinkData } from '../client/index.ts'

const data: PairLinkData = {
  v: 1,
  n: 'Studio Mac',
  a: ['192.168.1.20', '100.101.102.103'],
  p: 47321,
  k: 'a'.repeat(43),
  t: 'b'.repeat(22),
  s: 'c'.repeat(43),
  x: 1_765_000_000_000
}

test('a pair link round-trips', () => {
  const link = encodePairLink(data)
  assert.ok(link.startsWith(PAIR_LINK_PREFIX))
  assert.deepEqual(decodePairLink(link), data)
})

test('a link that is not a pair link or has missing fields is refused', () => {
  assert.equal(decodePairLink('https://example.com/#x'), null)
  assert.equal(decodePairLink(`${PAIR_LINK_PREFIX}not-base64!`), null)
  const { k: _k, ...missing } = data
  assert.equal(decodePairLink(encodePairLink(missing as PairLinkData)), null)
})
