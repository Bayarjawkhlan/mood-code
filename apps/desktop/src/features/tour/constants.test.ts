import { expect, it } from 'vitest'
import { TOUR_STOPS } from './constants'

const FILES = import.meta.glob<string>('../{sidebar,shell,pomodoro,music}/components/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true
})

// A stop without its part is left out without a word, so a rename would shorten the tour unnoticed.
it('has a part of the app marked for every stop', () => {
  const source = Object.values(FILES).join('\n')
  for (const { target } of TOUR_STOPS) {
    const [, attribute, name] = target?.match(/^\[([\w-]+)="([\w-]+)"\]$/) ?? []
    if (attribute === 'data-tour') expect(source).toContain(`data-tour='${name}'`)
    else if (attribute !== undefined) expect(source).toContain(`${attribute}={id}`)
  }
})
