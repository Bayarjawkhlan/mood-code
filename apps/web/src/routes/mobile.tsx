import { createFileRoute, Link } from '@tanstack/react-router'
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
  <div className="rounded-xl border bg-card p-6 sm:p-8" aria-hidden="true">
    <div className="flex items-center justify-between gap-3">
      <div className="flex flex-col items-center gap-3">
        <div className="flex size-16 items-center justify-center rounded-xl border bg-background sm:size-20">
          <SmartphoneIcon className="size-7 text-primary" strokeWidth={1.5} />
        </div>
        <span className="font-mono text-xs text-muted-foreground">Phone</span>
      </div>
      <div className="relative -mt-7 flex flex-1 items-center">
        <div className="h-px flex-1 bg-[repeating-linear-gradient(90deg,var(--accent)_0_6px,transparent_6px_12px)]" />
        <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-background px-3 py-1 font-mono text-[11px] text-accent">
          <LockIcon className="size-3" />
          encrypted
        </div>
      </div>
      <div className="flex flex-col items-center gap-3">
        <div className="flex size-16 items-center justify-center rounded-xl border bg-background sm:size-20">
          <LaptopIcon className="size-7 text-primary" strokeWidth={1.5} />
        </div>
        <span className="font-mono text-xs text-muted-foreground">Computer</span>
      </div>
    </div>
    <div className="mt-8 flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
      <QrCodeIcon className="size-5 shrink-0 text-primary" strokeWidth={1.5} />
      Paired once by QR code. No account, no relay server.
    </div>
  </div>
)

const MobilePage = () => (
  <section className="wrap py-16 md:py-24">
    <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16">
      <div>
        <p className="eyebrow enter">Mobile</p>
        <h1
          className="enter mt-4 text-4xl font-semibold tracking-tight text-balance text-primary md:text-5xl"
          style={{ animationDelay: '60ms' }}
        >
          Mood Code on your phone is coming
        </h1>
        <p className="enter mt-5 max-w-xl text-lg text-muted-foreground" style={{ animationDelay: '120ms' }}>
          A phone app for iPhone and Android is in the works, so you can follow your sessions and answer approval
          cards away from your desk. Store links will be on this page when it ships.
        </p>
        <div className="enter mt-8 flex flex-col gap-3 sm:flex-row" style={{ animationDelay: '180ms' }}>
          <Link to="/download" className="btn-primary px-5">
            Download the desktop app
          </Link>
        </div>
      </div>
      <div className="enter" style={{ animationDelay: '240ms' }}>
        <PairingDiagram />
      </div>
    </div>

    <div className="mt-20 border-t pt-12">
      <h2 className="text-2xl font-semibold tracking-tight text-primary md:text-3xl">How pairing will work</h2>
      <ol className="mt-8 grid gap-8 md:grid-cols-3">
        {STEPS.map((step, index) => (
          <li key={step.title}>
            <span className="font-mono text-sm text-accent">0{index + 1}</span>
            <h3 className="mt-2 font-medium text-primary">{step.title}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{step.body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-10 max-w-2xl text-sm text-muted-foreground">
        Details can change before the first release. The{' '}
        <Link to="/privacy" hash="mobile" className="text-link">
          privacy policy
        </Link>{' '}
        will be updated before pairing ships.
      </p>
    </div>
  </section>
)

export const Route = createFileRoute('/mobile')({ component: MobilePage })
