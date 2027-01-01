import { useSiteContent, useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { ArrowRight } from 'lucide-react'
import { Eyebrow, SectionIntro } from '#/site/landing/Ambient'
import { FrameSection } from '#/site/landing/Frame'
import { cn } from '#/lib/utils'

type Cell = { text: string }

/** The short version, all four side by side. */

function CellView({ cell, ours }: { cell: Cell; ours: boolean }) {
  return <span className={cn('text-[14px]', ours ? 'font-medium text-foreground' : 'text-muted-foreground')}>{cell.text}</span>
}

export function CompareHubPage() {
  const { COMPARISONS } = useSiteContent()
  const tx = useSiteText()
  const COLUMNS = ['Orbit', ...COMPARISONS.map((item) => item.name)]
  const MATRIX = COMPARISONS[0].facts.map((fact, index) => ({
    question: fact.label,
    cells: [{ text: fact.orbit }, ...COMPARISONS.map((item) => ({ text: item.facts[index].competitor }))],
  }))

  return (
    <div>
      <FrameSection topRule={false} inner="px-5 pt-12 pb-14 sm:px-10 sm:pt-16 sm:pb-16">
        <Eyebrow>{tx("Compare")}</Eyebrow>
        <h1 className="font-statement mt-4 max-w-3xl text-[clamp(2rem,3.8vw,3rem)] leading-[1.1] text-foreground">
          {tx("How orbit compares, in plain terms.")}
        </h1>
        <p className="mt-5 max-w-[62ch] text-base leading-relaxed text-muted-foreground sm:text-[17px]">
          {tx("Compare where your code runs, who operates the server and what each approach gives your team.")}
        </p>
      </FrameSection>

      {/* One row per comparison */}
      <FrameSection inner="p-0">
        <div className="grid grid-cols-1 md:grid-cols-3">
          {COMPARISONS.map((c, i) => (
            <Link
              key={c.slug}
              to={`/compare/${c.slug}`}
              className={cn(
                'group flex flex-col justify-between px-5 py-8 transition-colors hover:bg-canvas sm:px-8',
                i < COMPARISONS.length - 1 && 'border-b border-border md:border-r md:border-b-0',
              )}
            >
              <div>
                <div className="font-mono text-[11.5px] font-medium tracking-[0.08em] text-signal-ink uppercase">{tx('vs {name}').replace('{name}', tx(c.name))}</div>
                <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{c.tagline}</p>
              </div>
              <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                {tx("Read the comparison")}
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </FrameSection>

      <FrameSection>
        <SectionIntro eyebrow={tx("Side by side")} title={tx("The short version.")} />
      </FrameSection>
      <FrameSection inner="p-0">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="px-5 py-4 sm:px-8"><span className="sr-only">{tx('Comparison criteria')}</span></th>
                {COLUMNS.map((col, i) => (
                  <th
                    key={col}
                    scope="col"
                    className={cn(
                      'border-l border-border px-5 py-4 font-mono text-[12px] font-medium tracking-[0.06em] uppercase',
                      i === 0 ? 'bg-signal-soft text-signal-ink' : 'text-muted-foreground',
                    )}
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATRIX.map((row, r) => (
                <tr key={row.question} className={cn('transition-colors hover:bg-canvas', r < MATRIX.length - 1 && 'border-b border-border')}>
                  <th scope="row" className="px-5 py-4 text-[15px] font-normal text-foreground sm:px-8">{row.question}</th>
                  {row.cells.map((cell, i) => (
                    <td key={i} className={cn('border-l border-border px-5 py-4', i === 0 && 'bg-signal-soft/40')}>
                      <CellView cell={cell} ours={i === 0} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FrameSection>
    </div>
  )
}
