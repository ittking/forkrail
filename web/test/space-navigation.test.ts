import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory } from '@tanstack/react-router'
import {
  replaceDetail,
  detailParent,
  matchesSetting,
  monitoringScope,
  monitorSearch,
  legacyMonitor,
  navigation,
  projectTabs,
  primary,
  workspaceSettings,
  projectSettings,
} from '../src/lib/space-navigation.ts'
import { instancePages } from '../src/lib/instance-pages.ts'
test('project monitoring retains the project and selects the monitoring rail icon', () => {
  for (const id of [...projectTabs, ...projectSettings, 'analytics', 'logs']) {
    const nav = navigation('/w/demo/projects/prj-1/' + id)
    assert.ok(nav.valid)
    const monitor = ['resources', 'analytics', 'logs'].includes(id)
    assert.equal(nav.active, monitor ? 'resources' : 'dashboard')
    assert.equal(nav.group, monitor ? 'resources' : 'projects')
    assert.equal(nav.project, 'prj-1')
  }
})
test('workspace groups and system pages share navigation without accepting arbitrary subpaths', () => {
  for (const section of primary) assert.equal(navigation('/w/demo/' + section).active, section)
  for (const id of workspaceSettings) assert.equal(navigation('/w/demo/' + id).active, 'settings')
  for (const [href] of instancePages) assert.equal(navigation(href).active, href === '/infrastructure' ? 'resources' : 'system')
  for (const url of ['/w/demo/members/other', '/w/demo/projects/id/members', '/w/demo/projects/id/config/other', '/w/demo/bogus'])
    assert.equal(navigation(url).valid, false)
})

test('dashboard and breadcrumbs follow the sidebar groups', () => {
  for (const path of ['/w/demo', '/w/demo/dashboard']) {
    const nav = navigation(path)
    assert.ok(nav.valid)
    assert.equal(nav.page, 'dashboard')
    assert.equal(nav.group, 'projects')
  }
  for (const id of ['members', ...workspaceSettings]) assert.equal(navigation('/w/demo/' + id).group, 'workspace')
  for (const [href] of instancePages) assert.equal(navigation(href).group, href === '/infrastructure' ? 'resources' : 'system')
  assert.equal(navigation('/w/demo/dashboard/id').valid, false)
})

test('settings share one rail entry without swallowing project settings', () => {
  for (const page of ['preferences', 'account', 'notices', ...workspaceSettings]) {
    const route = navigation('/w/demo/' + page)
    assert.ok(route.valid)
    assert.equal(route.area, 'settingsHub')
  }
  for (const [href] of instancePages) assert.equal(navigation(href).area, href === '/infrastructure' ? 'resources' : 'settingsHub')
  assert.equal(navigation('/w/demo/projects/id/git').area, 'projects')
  assert.equal(navigation('/w/demo/projects/id/preferences').valid, false)
  assert.equal(navigation('/w/demo/members').area, 'members')
})

test('monitoring and logs share the same sidebar and breadcrumb group', () => {
  for (const suffix of ['resources', 'analytics', 'logs', 'projects/id/logs']) {
    const route = navigation('/w/demo/' + suffix)
    assert.ok(route.valid)
    assert.equal(route.area, 'resources')
    assert.equal(route.group, 'resources')
    assert.equal(route.active, 'resources')
  }
  const activity = navigation('/w/demo/activity')
  assert.equal(activity.area, 'settingsHub')
  assert.equal(activity.group, 'workspace')
  assert.equal(replaceDetail('/w/demo/preferences', '/w/demo/activity'), true)
  assert.equal(navigation('/w/demo/projects/id/activity').valid, false)
})

test('settings search includes nested preferences and developer tools', () => {
  const prefs = ['/w/demo/preferences', '偏好设置', 'Preferences'] as const
  for (const keyword of ['语言', '主题', '外观', 'THEME', 'Preferences']) assert.ok(matchesSetting(keyword, '个人', prefs))
  assert.ok(!matchesSetting('GitHub', '个人', prefs))
  assert.ok(matchesSetting('mcp', 'demo', ['/w/demo/access', '开发者访问', 'Developer access']))
})

test('server resources stay instance-only under monitoring', () => {
  const route = navigation('/infrastructure')
  assert.ok(route.system)
  assert.equal(route.area, 'resources')
  assert.equal(route.spaceId, '')
  assert.equal(navigation('/w/demo/infrastructure').valid, false)
  assert.equal(navigation('/w/demo/projects/id/infrastructure').valid, false)
})

test('direct entries leave app details and return to the corresponding workspace view', () => {
  const app = '/w/demo/projects/id'
  for (const page of [...projectTabs, ...projectSettings, 'logs', 'analytics']) {
    const parent = detailParent(navigation(app + '/' + page))
    assert.ok(parent)
    assert.ok(navigation(parent).valid)
    assert.equal(navigation(parent).project, '')
  }
  assert.equal(detailParent(navigation(app + '/network')), '/w/demo/dashboard')
  assert.equal(detailParent(navigation(app + '/logs')), '/w/demo/logs')
  assert.equal(detailParent(navigation('/infrastructure'), 'demo'), '/w/demo/resources')
  assert.equal(navigation('/settings/git').valid, false)
  assert.equal(detailParent(navigation('/w/demo/account')), undefined)
  for (const page of ['dashboard', 'members', 'resources', 'logs', 'analytics']) {
    assert.equal(detailParent(navigation('/w/demo/' + page)), undefined)
  }
})

test('deployments, domains and storage are app details only', () => {
  for (const page of ['releases', 'domains', 'storage']) {
    assert.ok(!primary.some((item) => String(item) === page))
    assert.equal(navigation('/w/demo/' + page).valid, false)
    const route = navigation('/w/demo/projects/id/' + page)
    assert.ok(route.valid)
    assert.equal(route.area, 'projects')
    assert.equal(detailParent(route), '/w/demo/dashboard')
  }
})

test('one back action restores the original list after switching app menus', () => {
  for (const start of ['/w/demo/dashboard', '/w/demo/dashboard?range=week', '/w/demo/logs', '/w/demo/git']) {
    const history = createMemoryHistory({ initialEntries: [start] })
    for (const suffix of ['one', 'one/releases', 'one/network', 'one/config', 'one/logs', 'two/logs', 'two', 'two/storage']) {
      const to = '/w/demo/projects/' + suffix
      if (replaceDetail(history.location.pathname, to)) history.replace(to)
      else history.push(to)
    }
    assert.equal(history.length, 2)
    history.back()
    assert.equal(history.location.href, start)
  }
  assert.equal(replaceDetail('/w/demo/projects/one', '/w/other/projects/two'), false)
  assert.equal(replaceDetail('/w/demo/projects/one', '/w/demo/members'), false)
})

test('settings retain their entry page through personal, workspace and instance menus', () => {
  for (const start of ['/w/demo/members?role=admin', '/w/demo/projects/id/network', '/infrastructure']) {
    const history = createMemoryHistory({ initialEntries: [start] })
    const settings = [
      ...['preferences', 'account', 'notices', ...workspaceSettings].map((page) => '/w/demo/' + page),
      ...instancePages.map(([url]) => url).filter((url) => url !== '/infrastructure'),
      '/w/demo/preferences',
    ]
    for (const to of settings) {
      assert.equal(detailParent(navigation(to), 'demo'), undefined)
      if (replaceDetail(history.location.pathname, to)) history.replace(to)
      else history.push(to)
    }
    assert.equal(history.length, 2)
    history.back()
    assert.equal(history.location.href, start)
  }
  assert.equal(replaceDetail('/w/demo/account', '/w/other/settings'), false)
  assert.equal(replaceDetail('/w/demo/settings', '/w/demo/projects/id/git'), false)
  assert.equal(detailParent(navigation('/settings/backups')), undefined)
})

test('monitoring details share a back step, while workspace lists remain distinct', () => {
  assert.equal(replaceDetail('/w/demo/logs', '/infrastructure'), false)
  assert.equal(replaceDetail('/infrastructure', '/w/demo/projects/id/analytics'), true)
  assert.equal(replaceDetail('/w/demo/projects/id/logs', '/infrastructure'), true)
  assert.equal(replaceDetail('/infrastructure', '/w/demo/resources'), false)
  assert.equal(replaceDetail('/w/demo/projects/id/logs', '/w/demo/activity'), false)
})

test('monitoring sidebar shows the same scope as the data request', () => {
  const apps = [{ id: 'first' }, { id: 'second' }]
  assert.equal(monitoringScope(apps), undefined)
  assert.equal(monitoringScope(apps, 'second'), apps[1])
  assert.equal(monitoringScope(apps, 'unknown'), undefined)
  assert.equal(monitoringScope([]), undefined)
})

test('monitoring filters never turn the workspace sidebar into app details', () => {
  for (const page of ['resources', 'logs', 'analytics']) {
    const path = '/w/demo/' + page
    const route = navigation(path, 'prj-one')
    assert.equal(route.project, '')
    assert.equal(route.scopeId, 'prj-one')
    assert.equal(route.area, 'resources')
    assert.equal(detailParent(route), undefined)
    assert.equal(navigation(path).scopeId, '')
    assert.equal(navigation(path, 'prj-two').page, page)
    assert.deepEqual(legacyMonitor('/w/demo/projects/prj-one/' + page), {
      to: path,
      search: { app: 'prj-one' },
      replace: true,
    })
    for (const next of ['resources', 'logs', 'analytics']) {
      assert.deepEqual(monitorSearch(route, '/w/demo/' + next), { app: 'prj-one' })
    }
    for (const next of ['/w/demo/dashboard', '/w/demo/activity', '/w/demo/projects/prj-two', '/w/other/resources']) {
      assert.deepEqual(monitorSearch(route, next), {})
    }
  }
})

test('only an explicit filter or an app detail supplies monitoring scope', () => {
  const app = navigation('/w/demo/projects/prj-one/network', 'prj-other')
  assert.equal(app.scopeId, '')
  assert.deepEqual(monitorSearch(app, '/w/demo/resources'), { app: 'prj-one' })
  assert.deepEqual(monitorSearch(navigation('/w/demo/analytics'), '/w/demo/logs'), {})
  assert.equal(navigation('/w/demo/activity', 'prj-one').scopeId, '')
  assert.equal(legacyMonitor('/w/demo/projects/prj-one/git'), undefined)
  assert.equal(legacyMonitor('/w/demo/projects/prj-one/logs/extra'), undefined)
})
