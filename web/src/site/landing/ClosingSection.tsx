import { useSiteText } from '#/site/localize'
import { Link } from '#/site/router'
import { OrbitLogo } from '#/site/brand'
import { ArrowRight } from 'lucide-react'
import { BrandBackdrop } from '#/site/landing/Backdrop'
import { FrameSection } from '#/site/landing/Frame'
import { InstallActions } from '#/site/landing/InstallActions'

export function ClosingSection() {
  const tx = useSiteText()
  return (
    <FrameSection className="overflow-hidden" inner="px-5 py-20 sm:px-10 sm:py-28" backdrop={<BrandBackdrop />}>
      <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <h2 className="font-statement text-[clamp(2.1rem,4.4vw,3.4rem)] leading-[1.06] text-foreground">
            {tx("Stop renting your platform.")}
          </h2>
          <p className="mt-5 max-w-[50ch] text-base leading-relaxed text-muted-foreground sm:text-[17px]">
            {tx("Keep the workflow your team already knows and run it on AWS infrastructure you own. Free and open source.")}
          </p>
          <InstallActions
            className="mt-8"
            more={
              <Link to="/compare/vercel" className="group inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
                {tx("Compare with Vercel")}
                <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
              </Link>
            }
          />
        </div>
        <div className="hidden justify-end lg:col-span-4 lg:flex">
          <OrbitLogo className="size-40 text-foreground transition-transform duration-300 ease-out motion-safe:hover:-rotate-6" />
        </div>
      </div>
    </FrameSection>
  )
}
