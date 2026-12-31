import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const httpGet = vi.hoisted(() => vi.fn())
vi.mock('@capacitor/core', () => ({
  CapacitorHttp: { get: httpGet },
}))

import { basicAuthHeader, fetchOpds, normalizeOpdsUrl, parseOpdsFeed } from '../src/opds'

describe('normalizeOpdsUrl', () => {
  test('appends /opds when only the host root is given', () => {
    expect(normalizeOpdsUrl('https://book.example.uk')).toBe('https://book.example.uk/opds')
    expect(normalizeOpdsUrl('https://book.example.uk/')).toBe('https://book.example.uk/opds')
  })

  test('keeps an explicit /opds path and strips trailing slashes', () => {
    expect(normalizeOpdsUrl('https://book.example.uk/opds')).toBe('https://book.example.uk/opds')
    expect(normalizeOpdsUrl('https://book.example.uk/opds/')).toBe('https://book.example.uk/opds')
  })
})

describe('fetchOpds', () => {
  beforeEach(() => httpGet.mockReset())

  test('normalizes a root-only URL to /opds before requesting', async () => {
    httpGet.mockResolvedValue({ status: 200, data: xml, headers: {}, url: 'https://book.example.uk/opds' })
    await fetchOpds('https://book.example.uk', { username: 'u', password: 'p' }, 'https://book.example.uk/opds')
    expect(httpGet.mock.calls[0][0].url).toBe('https://book.example.uk/opds')
  })

  test('sends Authorization when the URL shares the authBase origin', async () => {
    httpGet.mockResolvedValue({ status: 200, data: xml, headers: {}, url: 'x' })
    await fetchOpds('https://book.example.uk/opds', { username: 'u', password: 'p' }, 'https://book.example.uk/opds')
    expect(httpGet.mock.calls[0][0].headers.Authorization).toMatch(/^Basic /)
  })

  test('omits Authorization when a next-page URL points to another origin', async () => {
    httpGet.mockResolvedValue({ status: 200, data: xml, headers: {}, url: 'x' })
    await fetchOpds('https://cdn.other/opds?page=2', { username: 'u', password: 'p' }, 'https://book.example.uk/opds')
    expect(httpGet.mock.calls[0][0].headers).toEqual({})
  })

  test('explains when the server returns an HTML login page instead of a feed', async () => {
    httpGet.mockResolvedValue({
      status: 200,
      data: '<!DOCTYPE html><html><title>Calibre-Web | 登入</title></html>',
      headers: {},
      url: 'https://book.example.uk/login',
    })
    await expect(
      fetchOpds('https://book.example.uk/opds', { username: 'u', password: 'p' }, 'https://book.example.uk/opds'),
    ).rejects.toThrow(/登入頁面/)
  })
})

describe('basicAuthHeader', () => {
  test('encodes CJK credentials as UTF-8 instead of throwing', () => {
    const header = basicAuthHeader({ username: '使用者', password: '密碼123' })
    const bytes = Uint8Array.from(atob(header.replace('Basic ', '')).split('').map((c) => c.charCodeAt(0)))
    const decoded = new TextDecoder().decode(bytes)
    expect(decoded).toBe('使用者:密碼123')
  })
})

const xml = readFileSync('tests/fixtures/opds-feed.xml', 'utf8')

describe('parseOpdsFeed', () => {
  const feed = parseOpdsFeed(xml)

  test('parses feed title and navigation links', () => {
    expect(feed.title).toBe('測試書庫')
    expect(feed.nextUrl).toBe('/opds?page=2')
    expect(feed.searchUrl).toBe('/opds/search?q={searchTerms}')
  })

  test('parses a full entry with cover and download link', () => {
    expect(feed.entries[0]).toEqual({
      id: 'urn:uuid:aaa',
      title: '測試小說 第一卷',
      authors: ['作者甲'],
      coverUrl: '/opds/cover/1',
      downloadUrl: '/opds/download/1',
    })
  })

  test('falls back to a stable URL-hash id when <id> is missing', () => {
    const e = feed.entries[1]
    expect(e.title).toBe('無ID的書')
    expect(e.authors).toEqual(['作者乙', '作者丙'])
    expect(e.coverUrl).toBeUndefined()
    expect(e.id).not.toBe('') 
    expect(parseOpdsFeed(xml).entries[1].id).toBe(e.id)
    expect(e.id).not.toBe(feed.entries[0].id)
  })

  test('keeps entries without a download link', () => {
    expect(feed.entries[2].id).toBe('urn:uuid:ccc')
    expect(feed.entries[2].downloadUrl).toBeUndefined()
  })

  test('parses navigation links for catalog entries', () => {
    expect(feed.entries[3].navUrl).toBe('/opds/nav/popular')
    expect(feed.entries[3].downloadUrl).toBeUndefined()
    expect(feed.entries[0].navUrl).toBeUndefined()
  })
})
