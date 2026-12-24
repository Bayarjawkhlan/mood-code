import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { ipc } from '@/lib/ipc'
import type { DictationEvent, DictationOptions, DictationPiece } from '@/lib/ipc'
import { showDictationError, showOutcome, showRefusal } from './microphone'
import { addPiece, transcriptText } from './transcript'
import type { Transcript } from './transcript'

export type DictationListener = {
  onPiece: (piece: DictationPiece) => void
  // Comes once after every start with everything that was said, '' when it was cancelled.
  onEnd: (text: string) => void
}

export type Activity = 'idle' | 'starting' | 'recording' | 'transcribing'

export type RunnerState = { activity: Activity; isFinishing: boolean }

type Run = {
  id: number | null
  transcript: Transcript
  listener: DictationListener
  // What waits for the last words.
  then: ((text: string) => void) | null
}

type End = 'finished' | 'failed' | 'cancelled'

export const createDictationRunner = (onChange: (state: RunnerState) => void) => {
  let running: Run | null = null
  let activity: Activity = 'idle'

  const change = (next: Activity) => {
    activity = next
    onChange({ activity, isFinishing: running !== null && running.then !== null })
  }

  const end = (run: Run, how: End) => {
    if (running !== run) return
    running = null
    change('idle')
    const text = how === 'cancelled' ? '' : transcriptText(run.transcript)
    run.listener.onEnd(text)
    if (how === 'finished') run.then?.(text)
  }

  const handleEvent = (run: Run, event: DictationEvent) => {
    if (running !== run) {
      if (event.type === 'starting') ipc.voiceDictationCancel(event.id).catch(showDictationError)
      return
    }
    switch (event.type) {
      case 'starting':
        run.id = event.id
        return
      case 'piece':
        run.transcript = addPiece(run.transcript, event)
        run.listener.onPiece(event)
        return
      case 'stopped':
        change('transcribing')
        return
      case 'finished':
        end(run, 'finished')
        showOutcome(event.outcome)
        return
      case 'failed':
        end(run, 'failed')
        showDictationError(event.message)
    }
  }

  // `prepare` answers null when there is nothing to start yet.
  const start = async (prepare: () => Promise<DictationOptions | null>, listener: DictationListener) => {
    if (running) return
    const run: Run = { id: null, transcript: { settled: '', open: '' }, listener, then: null }
    running = run
    change('starting')
    try {
      const options = await prepare()
      if (options === null) end(run, 'failed')
      if (options === null || running !== run) return
      const recording = await ipc.voiceDictationStart(options, (event) => handleEvent(run, event))
      if (recording.type === 'ended') {
        end(run, 'finished')
        return
      }
      if (recording.type === 'refused') {
        const isWanted = running === run
        end(run, 'failed')
        if (isWanted) showRefusal(recording.reason)
        return
      }
      if (running !== run) return
      if (recording.fellBack) toast(t`Your chosen microphone is not connected. Recording from the system default.`)
      if (activity === 'starting') change('recording')
    } catch (error) {
      end(run, 'failed')
      showDictationError(error)
    }
  }

  // Without an id nothing was sent to the microphone yet. One that is on its way is cancelled when its id arrives.
  const stop = () => {
    if (!running) return
    if (running.id === null) end(running, 'finished')
    else if (activity !== 'transcribing') ipc.voiceDictationStop(running.id).catch(showDictationError)
  }

  const cancel = () => {
    const run = running
    if (!run) return
    end(run, 'cancelled')
    if (run.id !== null) ipc.voiceDictationCancel(run.id).catch(showDictationError)
  }

  // Closes the microphone, waits for the last words and then hands over the whole text. An engine that fails, `cancel`
  // and `abandonFinish` leave `then` uncalled.
  const finish = (then: (text: string) => void) => {
    if (!running) {
      then('')
      return
    }
    running.then = then
    change(activity)
    stop()
  }

  // False when nothing waited for the last words. They still come.
  const abandonFinish = () => {
    if (!running?.then) return false
    running.then = null
    change(activity)
    return true
  }

  return { start, stop, cancel, finish, abandonFinish }
}

export type DictationRunner = ReturnType<typeof createDictationRunner>
