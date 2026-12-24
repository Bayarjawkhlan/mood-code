import { describe, expect, it } from 'vitest'
import { folderInMark, placesIn, remotePaths } from './places'

const found = (text: string) =>
  placesIn(text).map(({ index, length, paths, line, column }) => [
    text.slice(index, index + length),
    paths.at(-1),
    line,
    column
  ])

describe('placesIn', () => {
  it.each([
    ['src/a.ts:12:5 - error TS2322', 'src/a.ts:12:5', 'src/a.ts', 12, 5],
    ['  --> src/main.rs:3:18', 'src/main.rs:3:18', 'src/main.rs', 3, 18],
    ['src/a.ts(12,5): error TS2304: no', 'src/a.ts(12,5)', 'src/a.ts', 12, 5],
    ['Makefile:7: recipe failed', 'Makefile:7', 'Makefile', 7, 1],
    ['error:./x/a.go:9:', './x/a.go:9', './x/a.go', 9, 1],
    ['  File "my dir/a.py", line 31, in main', 'File "my dir/a.py", line 31', 'my dir/a.py', 31, 1],
    ["'my dir/a.ts':4:2", "'my dir/a.ts':4:2", 'my dir/a.ts', 4, 2],
    ['at file:///p/my%20dir/a.mjs:10:5', 'file:///p/my%20dir/a.mjs:10:5', '/p/my dir/a.mjs', 10, 5],
    ['/p/überall/文.ts:1:2', '/p/überall/文.ts:1:2', '/p/überall/文.ts', 1, 2]
  ])('%s', (text, link, path, line, column) => {
    expect(found(text)).toEqual([[link, path, line, column]])
  })

  it('offers a path with and without the brackets before it', () => {
    expect(placesIn('    at run (/p/a.ts:10:5)')[0]?.paths).toEqual(['(/p/a.ts', '/p/a.ts'])
    expect(placesIn('[id]/page.tsx:3:1')[0]?.paths).toEqual(['[id]/page.tsx', 'id]/page.tsx'])
    expect(placesIn('path=src/a.ts:3')[0]?.paths).toEqual(['path=src/a.ts', 'src/a.ts'])
  })

  it('finds several in one line', () => {
    expect(found('a.ts:1:2 b.ts:3').map(([link]) => link)).toEqual(['a.ts:1:2', 'b.ts:3'])
  })

  it.each([
    'at 12:30:45 today',
    'http://localhost:5173/src/a.ts:10:5',
    'localhost:8080/index.html',
    'took 3.5:1',
    'a.ts:0',
    'no place here: 12',
    ': 4'
  ])('leaves %s alone', (text) => {
    expect(found(text)).toEqual([])
  })

  it('stays quick on a long line', () => {
    const start = performance.now()
    placesIn(`${'a'.repeat(100_000)} ${'(1,'.repeat(10_000)} ${':1x'.repeat(10_000)}`)
    expect(performance.now() - start).toBeLessThan(200)
  })
})

it('folderInMark', () => {
  expect(folderInMark('P;Cwd=/tmp/a\\x3bb;n0nce')).toBe('/tmp/a;b')
  expect(folderInMark('P;Cwd=/a\\\\x41')).toBe('/a\\x41')
  expect(folderInMark('P;Cwd=/caf\\xc3\\xa9/100%/überall')).toBe('/café/100%/überall')
  expect(folderInMark('P;Cwd=/\\xff')).toBeNull()
  expect(folderInMark('R')).toBeNull()
})

it('remotePaths stay in the project', () => {
  const project = { root: 'moodenv://mac/p1', there: '/home/me/shop' }
  const folders = ['/home/me/shop/apps/web', 'moodenv://mac/p1']
  expect(remotePaths(project, folders, ['src/a.ts'])).toEqual([
    'moodenv://mac/p1/apps/web/src/a.ts',
    'moodenv://mac/p1/src/a.ts'
  ])
  expect(remotePaths(project, folders, ['../../b.ts'])).toEqual(['moodenv://mac/p1/b.ts'])
  expect(remotePaths(project, folders, ['/etc/passwd', '/home/me/shop/c.ts'])).toEqual(['moodenv://mac/p1/c.ts'])
})
