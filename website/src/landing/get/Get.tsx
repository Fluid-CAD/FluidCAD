import { useEffect, useState } from 'react'
import Link from '@docusaurus/Link'
import {
  IconBrandApple,
  IconBrandWindows,
  IconWorld
} from '@tabler/icons-react'
import { usePluginData } from '@docusaurus/useGlobalData'
import useDocusaurusContext from '@docusaurus/useDocusaurusContext'
import type { DesktopRelease } from '../../../plugins/desktop-release'
import { ONLINE_VERSION_URL } from '../../lib/online-version'
import { Section } from '../Section'
import styles from './Get.module.css'

type PlatformId = 'mac' | 'windows' | 'linux'

// Original Tux by Larry Ewing and The GIMP; see static/img/landing/ATTRIBUTION.md.
function LinuxLogo({ size = 36 }: { size?: number; stroke?: number }) {
  return (
    <img
      className={styles.linuxLogo}
      src="/img/landing/linux-tux.png"
      width={size}
      height={size}
      alt=""
    />
  )
}

const PLATFORM_ICONS = { mac: IconBrandApple, windows: IconBrandWindows, linux: LinuxLogo }
const PLATFORMS: { id: PlatformId; name: string; detail: string }[] = [
  { id: 'mac', name: 'macOS', detail: 'Apple silicon, signed and notarized' },
  { id: 'windows', name: 'Windows', detail: '64-bit installer' },
  { id: 'linux', name: 'Linux', detail: 'AppImage, .deb and .rpm, x86-64' }
]

/**
 * Which build this visitor wants, guessed from the browser.
 *
 * Only ever a guess, so it decides the *placement* and nothing else: every
 * platform is on the page, and a wrong guess costs one glance rather than a
 * hunt through a menu. Resolved after mount because the server has no idea
 * who is asking.
 */
function detectPlatform(): PlatformId | null {
  const data = (navigator as { userAgentData?: { platform?: string } }).userAgentData
  const hint = `${data?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent}`
  if (/mac|iphone|ipad/i.test(hint)) {
    return 'mac'
  }
  if (/win/i.test(hint)) {
    return 'windows'
  }
  if (/linux|x11|cros/i.test(hint)) {
    return 'linux'
  }
  return null
}

function centred(mine: PlatformId): typeof PLATFORMS {
  const own = PLATFORMS.filter((p) => p.id === mine)
  const others = PLATFORMS.filter((p) => p.id !== mine)
  const middle = Math.floor(others.length / 2)
  return [...others.slice(0, middle), ...own, ...others.slice(middle)]
}

function megabytes(size: number): string {
  return `${Math.round(size / 1e5) / 10} MB`
}

export default function Get() {
  const release = usePluginData('fluidcad-desktop-release') as DesktopRelease
  const { siteConfig } = useDocusaurusContext()
  const { fluidcadVersion } = siteConfig.customFields as { fluidcadVersion: string }
  const [mine, setMine] = useState<PlatformId | null>(null)

  useEffect(() => setMine(detectPlatform()), [])

  // The visitor's own platform in the middle, the other two either side in
  // their usual order. Until the guess resolves the server's order stands, so
  // nothing shifts under a pointer that is already moving.
  const ordered = mine ? centred(mine) : PLATFORMS

  return (
    <Section id="get" ground="sunken">
      <div className={styles.head}>
        <h2 className={styles.title}>Download</h2>
      </div>

      <div className={styles.columns}>
        <div className={styles.desktop}>
          <h3 className={styles.columnTitle}>
            Desktop app
            {release.tag && <span className={styles.tag}>{release.tag}</span>}
          </h3>
          <ul className={styles.platforms}>
            {ordered.map((platform) => {
              const assets = release[platform.id]
              const PlatformIcon = PLATFORM_ICONS[platform.id]
              return (
                <li
                  key={platform.id}
                  className={styles.platform}
                  data-mine={platform.id === mine || undefined}
                >
                  <PlatformIcon size={36} stroke={1.5} aria-hidden="true" />
                  <div className={styles.platformText}>
                    <span className={styles.platformName}>
                      {platform.name}
                      {platform.id === mine && <span className={styles.yours}>your machine</span>}
                    </span>
                    <span className={styles.platformDetail}>{platform.detail}</span>
                  </div>
                  <div className={styles.platformActions}>
                    {assets.length > 0 ? (
                      assets.map((asset) => (
                        <a key={asset.url} className={styles.download} href={asset.url}>
                          {asset.label}
                          <span className={styles.size}>{megabytes(asset.size)}</span>
                        </a>
                      ))
                    ) : (
                      <span className={styles.pending}>Build not published yet</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          {ordered.every((p) => release[p.id].length === 0) && (
            <p className={styles.pendingNote}>
              The desktop builds are being cut now. Until they land on the release page, install the
              package and run <code>npx fluidcad serve</code>; it is the same engine and the same
              viewport, in a browser tab. <Link href={release.releasesUrl}>Watch the releases</Link>
              .
            </p>
          )}
        </div>

        <div className={styles.online}>
          <IconWorld size={36} stroke={1.5} aria-hidden="true" />
          <div className={styles.onlineText}>
            <h3 className={styles.onlineTitle}>Use it in your browser</h3>
            <p className={styles.onlineDetail}>
              Nothing to install. Your projects stay on your computer.
            </p>
          </div>
          <Link className={styles.secondary} href={ONLINE_VERSION_URL}>
            Open FluidCAD online
          </Link>
        </div>

        <div className={styles.below}>
          <h3 className={styles.otherTitle}>Other installation options</h3>
          <div className={styles.package}>
            <h4 className={styles.columnTitle}>
              Install with npm
              <span className={styles.tag}>{fluidcadVersion}</span>
            </h4>
            <pre className={styles.install}>
              <code>
                <span className={styles.prompt}>$</span> npm i fluidcad{'\n'}
                <span className={styles.prompt}>$</span> npx fluidcad init{'\n'}
                <span className={styles.prompt}>$</span> npx fluidcad serve
              </code>
            </pre>
            <p className={styles.packageNote}>
              Installed per project, so the engine and your editor&rsquo;s type hints resolve from
              the same <code>node_modules</code> as the model.
            </p>
            <div className={styles.actions}>
              <Link className={styles.primary} to="/docs/getting-started">
                Read the getting started guide
              </Link>
              <Link className={styles.secondary} href="https://github.com/Fluid-CAD/FluidCAD">
                Browse the source
              </Link>
            </div>
          </div>
        </div>
      </div>
    </Section>
  )
}
