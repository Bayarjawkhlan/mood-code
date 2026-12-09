import { Link, createFileRoute } from '@tanstack/react-router'
import { PhoneInboxScreen } from '@/components/demos/phone-screens'
import { Screenshot } from '@/components/screenshot'
import { LaptopIcon, LockIcon, QrCodeIcon, SmartphoneIcon } from 'lucide-react'

const STEPS = [
  {
    title: 'Show a QR code on your computer',
    body: 'In the Mood Code desktop app, choose to pair a phone. It shows a QR code that holds a one-time pairing key.'
  },
  {
    title: 'Scan it with the phone app',
    body: 'The phone and the computer exchange keys once. A phone that has not scanned the code cannot connect.'
  },
  {
    title: 'Your phone talks to your computer',
    body: 'The connection is direct and encrypted end to end. No relay server sits in between, and nothing is stored by us.'
  }
]

const PairingDiagram = () => (
  <div className='rounded-3xl border bg-surface p-6 sm:p-8' aria-hidden='true'>
    <div className='flex items-center justify-between gap-3'>
      <div className='flex flex-col items-center gap-3'>
        <div className='flex size-16 items-center justify-center rounded-xl border bg-background sm:size-20'>
          <SmartphoneIcon className='size-7 text-white' strokeWidth={1.5} />
        </div>
        <span className='font-mono text-xs text-muted-foreground'>Phone</span>
      </div>
      <div className='relative -mt-7 flex flex-1 items-center'>
        <div className='h-px flex-1 bg-[repeating-linear-gradient(90deg,var(--blue)_0_6px,transparent_6px_12px)]' />
        <div className='absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-background px-3 py-1 font-mono text-[11px] text-blue'>
          <LockIcon className='size-3' />
          encrypted
        </div>
      </div>
      <div className='flex flex-col items-center gap-3'>
        <div className='flex size-16 items-center justify-center rounded-xl border bg-background sm:size-20'>
          <LaptopIcon className='size-7 text-white' strokeWidth={1.5} />
        </div>
        <span className='font-mono text-xs text-muted-foreground'>Computer</span>
      </div>
    </div>
    <div className='mt-8 flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground'>
      <QrCodeIcon className='size-5 shrink-0 text-white' strokeWidth={1.5} />
      Paired once by QR code. No account, no relay server.
    </div>
  </div>
)

const MobilePage = () => (
  <section className='wrap py-16 md:py-24'>
    <div className='grid items-start gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16'>
      <div>
        <p className='enter font-mono text-sm font-medium text-orange'>Mobile</p>
        <h1
          className='mt-4 enter text-5xl font-semibold tracking-[-0.045em] text-balance text-white md:text-7xl'
          style={{ animationDelay: '60ms' }}
        >
          Mood Code on your phone is coming
        </h1>
        <p className='mt-5 max-w-xl enter text-lg text-muted-foreground' style={{ animationDelay: '120ms' }}>
          A phone app for iPhone and Android is in the works, so you can follow your threads, answer approval cards and
          check your Inbox away from your desk. Store links will be on this page when it ships.
        </p>
        <div className='mt-8 flex enter flex-col gap-3 sm:flex-row' style={{ animationDelay: '180ms' }}>
          <Link to='/download' className='btn-primary px-5'>
            Download the desktop app
          </Link>
        </div>
      </div>
      <div className='shot-ground flex enter-media justify-center py-4'>
        <Screenshot id='mobile-hero' priority standIn={<PhoneInboxScreen />} />
      </div>
    </div>

    <div className='mt-20 border-t pt-12'>
      <h2 className='text-2xl font-semibold tracking-tight text-white md:text-3xl'>How pairing will work</h2>
      <div className='mt-8'>
        <PairingDiagram />
      </div>
      <ol className='mt-10 grid gap-8 md:grid-cols-3'>
        {STEPS.map((step, index) => (
          <li key={step.title}>
            <span className='font-mono text-sm font-semibold text-lime'>0{index + 1}</span>
            <h3 className='mt-2 font-medium text-white'>{step.title}</h3>
            <p className='mt-2 text-sm text-muted-foreground'>{step.body}</p>
          </li>
        ))}
      </ol>
      <p className='mt-10 max-w-2xl text-sm text-muted-foreground'>
        Details can change before the first release. The{' '}
        <Link to='/privacy' hash='mobile' className='text-link'>
          privacy policy
        </Link>{' '}
        will be updated before pairing ships.
      </p>
    </div>
  </section>
)

export const Route = createFileRoute('/mobile')({ component: MobilePage })
