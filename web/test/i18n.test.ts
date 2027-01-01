import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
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
