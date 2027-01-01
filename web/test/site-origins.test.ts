import assert from 'node:assert/strict'
import { test } from 'node:test'
import './as-built.ts'
import { readSiteConfig, sitePage, unsupportedDownload } from '../src/server/site.ts'
import { installCommand, installerLinks, releaseAsset, SITE_ORIGIN } from '../src/site/links.ts'

test('explicit origins isolate the console, public pages and application domains', () => {
  const config = readSiteConfig({
    ORBIT_PUBLIC_ORIGIN: 'https://orbit.oopc.cc',
    ORBIT_CONSOLE_ORIGIN: 'https://console.orbit.oopc.cc',
    ORBIT_APPS_DOMAIN: 'apps.oopc.cc',
    DASHBOARD_PUBLIC_SITE: 'localhost:3040',
  })
  assert.deepEqual(config.publicHosts, ['orbit.oopc.cc'])
  assert.equal(config.publicOrigin, 'https://orbit.oopc.cc')
  assert.equal(config.consoleHost, 'console.orbit.oopc.cc')
  assert.equal(config.consoleOrigin, 'https://console.orbit.oopc.cc')
  assert.equal(config.appsDomain, 'apps.oopc.cc')
  assert.throws(() => readSiteConfig({ ORBIT_PUBLIC_ORIGIN: 'https://orbit.oopc.cc/docs' }), /ORBIT_PUBLIC_ORIGIN/)
  assert.throws(() => readSiteConfig({ ORBIT_CONSOLE_ORIGIN: 'https://apps.oopc.cc' }), /ORBIT_APPS_DOMAIN/)
  assert.throws(() => readSiteConfig({ ORBIT_CONSOLE_ORIGIN: SITE_ORIGIN, ORBIT_PUBLIC_ORIGIN: SITE_ORIGIN }), /different hosts/)
})

test('local host lists still work and unpublished downloads are excluded', () => {
  const config = readSiteConfig({ DASHBOARD_PUBLIC_SITE: ' localhost:3040, OTHER.EXAMPLE, on ' })
  assert.equal(config.publicOrigin, 'http://localhost:3040')
  assert.deepEqual(config.publicHosts, ['localhost:3040', 'other.example'])
  assert.equal(readSiteConfig({}).publicSite, false)
  for (const pathname of ['/install', '/server']) assert.equal(sitePage(pathname), true)
  for (const pathname of ['/install.ps1', '/download/mac']) {
    assert.equal(sitePage(pathname), false)
    assert.equal(unsupportedDownload(pathname), true)
  }
  assert.equal(releaseAsset('server-install.sh'), 'https://github.com/ittking/orbit/releases/latest/download/server-install.sh')
  assert.equal(installerLinks(installCommand(), config.publicOrigin), installCommand(config.publicOrigin))
})
