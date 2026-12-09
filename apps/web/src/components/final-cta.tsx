import { DownloadRow } from '@/components/download-row'
import { GithubMark } from '@/components/github-mark'
import { REPO_URL } from '@/lib/site'

export const FinalCta = () => (
  <div className='relative flex flex-col justify-center overflow-hidden bg-[radial-gradient(40%_70%_at_15%_100%,rgb(255_107_44/0.4),transparent),radial-gradient(40%_70%_at_85%_100%,rgb(59_130_255/0.4),transparent)] py-20 lg:flex-1 lg:py-16'>
    <div className='wrap grid items-start gap-10 lg:grid-cols-12 lg:gap-x-6'>
      <div className='lg:col-span-5'>
        <h2 className='h-section'>Download Mood Code</h2>
        <p className='mt-5 max-w-xl text-lg text-muted-foreground'>
          Free and open source. No account. Bring the agent CLIs you already pay for.
        </p>
      </div>
      <div className='flex flex-col items-start gap-2 lg:col-span-7'>
        <DownloadRow align='start' />
        <a href={REPO_URL} className='inline-flex min-h-11 items-center gap-2 text-sm text-white hover:text-orange'>
          <GithubMark className='size-4' />
          Read the source on GitHub
        </a>
      </div>
    </div>
  </div>
)
