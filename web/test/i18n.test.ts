import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { createInstance } from 'i18next'
import { localizeNotice } from '../src/i18n/notices.ts'
import notices from '../src/i18n/modules/notices.json' with { type: 'json' }
import { localizeError } from '../src/i18n/errors.ts'
import { detect, preference } from '../src/i18n/detect.ts'

test('language negotiation respects weights, order and regional tags', () => {
  assert.equal(detect('en;q=0.5,zh-Hans-CN;q=0.9'), 'zh-CN')
  assert.equal(detect('en-US,zh-CN'), 'en')
  assert.equal(detect('fr,zh-HK, en'), 'zh-CN')
  assert.equal(detect('zh-TW, en;q=0.8'), 'zh-CN')
  assert.equal(detect('ZH'), 'zh-CN')
  assert.equal(detect('zh;q=0, en;q=0.5'), 'en')
  assert.equal(detect('zh;q=1.2'), 'en')
  assert.equal(detect('fr,de,*'), 'en')
  assert.equal(detect(), 'en')
})

test('only supported manual preferences survive cookie parsing', () => {
  assert.equal(preference('zh-CN'), 'zh-CN')
  assert.equal(preference('en'), 'en')
  for (const value of [undefined, 'zh', 'auto', '__proto__', '']) assert.equal(preference(value), 'auto')
})

test('translation keys and named parameters agree in both catalogs', () => {
  function schema(locale: string) {
    const data = JSON.parse(readFileSync(new URL('../src/i18n/' + locale + '.json', import.meta.url), 'utf8'))
    const result: Record<string, string[]> = {}
    for (const group of Object.keys(data)) {
      for (const key of Object.keys(data[group])) {
        const message: string = data[group][key]
        assert.ok(message.trim(), group + '.' + key)
        result[group + '.' + key] = (message.match(/{{\w+}}/g) ?? []).sort()
      }
    }
    return result
  }
  assert.deepEqual(schema('zh-CN'), schema('en'))
})

test('feature catalogs contain complete pairs with matching parameters', () => {
  const dir = new URL('../src/i18n/modules/', import.meta.url)
  const base = JSON.parse(readFileSync(new URL('../en.json', dir), 'utf8'))
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const scope = file.slice(0, -5)
    const entries = JSON.parse(readFileSync(new URL(file, dir), 'utf8'))
    for (const key of Object.keys(entries)) {
      const name = scope + '.' + key
      const pair = entries[key]
      assert.ok(!Object.hasOwn(base[scope] ?? {}, key), name)
      assert.ok(Array.isArray(pair) && pair.length === 2, name)
      for (const value of pair) assert.ok(typeof value === 'string' && value.trim(), name)
      // A singular form can spell out “one” in place of the numeric count.
      const variables = (s: string) => [...new Set(s.match(/{{[^}]+}}/g) ?? [])]
        .filter((param) => !(key.endsWith('_one') && /^{{count(,.*)?}}$/.test(param))).sort()
      assert.deepEqual(variables(pair[0]), variables(pair[1]), name)
    }
  }
})

test('only recognized error messages change, retaining literal parameter values', () => {
  const message = "my-$&-test isn't a branch name"
  assert.equal(localizeError(message, 'en'), message)
  assert.equal(localizeError(message, 'zh-CN'), 'my-$&-test 不是有效的分支名')
  assert.equal(localizeError('Not a valid project name', 'zh-CN'), '应用名称无效')
  assert.equal(localizeError('Not a valid app name', 'zh-CN'), '应用名称无效')
  assert.equal(localizeError('no project my-project', 'en'), 'no app my-project')
  assert.equal(localizeError('An app named shop exists already.', 'zh-CN'), '名为 shop 的应用已存在。')
  for (const raw of ['unknown upstream error', 'log\n' + message, '']) assert.equal(localizeError(raw, 'zh-CN'), raw)
})

test('every known error template preserves parameters in the translated message', () => {
  const data = JSON.parse(readFileSync(new URL('../src/i18n/error-templates.json', import.meta.url), 'utf8'))
  for (const key of Object.keys(data)) {
    const fill = (s: string) => s.replace(/\{(\d+)\}/g, (_, n) => '100' + n)
    const args = (s: string) => [...new Set(s.match(/\{\d+\}/g))].sort()
    assert.deepEqual(args(key), args(data[key]), key)
    assert.equal(localizeError(fill(key), 'zh-CN'), fill(data[key]), key)
  }
})

test('deployment alerts preserve commit text and raw diagnostics', async () => {
  const i = createInstance()
  const zh = Object.fromEntries(Object.entries(notices).map(([key, pair]) => [key, pair[1]]))
  await i.init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: { notices: zh } } }, interpolation: { escapeValue: false } })
  const message = {
    type: 'deployment_failed', project: 'shop', title: 'Deployment failed: shop',
    body: 'Production deployment 1a (Fix the cart) failed while building: exit code 1',
  }
  const translated = localizeNotice(message, i.t, 'zh-CN')
  assert.equal(translated.title, '部署失败：shop')
  assert.match(translated.body, /生产部署 1a \(Fix the cart\).*构建.*exit code 1/)
  const original = { title: message.title, body: message.body }
  assert.deepEqual(localizeNotice(message, i.t, 'en'), original)
  assert.deepEqual(localizeNotice({ ...message, type: 'custom' }, i.t, 'zh-CN'), original)
})

test('the public site and dashboard use component menus for choices and suggestions', () => {
  const root = new URL('../src/', import.meta.url)
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.tsx')) continue
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.doesNotMatch(source, /<(?:select|datalist|option)(?=[\s/>])/, file)
  }
})
