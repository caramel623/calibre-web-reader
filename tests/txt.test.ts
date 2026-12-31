import { describe, expect, test } from 'vitest'
import JSZip from 'jszip'
import { convertTxtToEpub, decodeTxt, splitTxtChapters } from '../src/txt'

describe('decodeTxt', () => {
  test('decodes UTF-8', () => {
    const bytes = new TextEncoder().encode('第一章 你好，世界。')
    expect(decodeTxt(bytes)).toBe('第一章 你好，世界。')
  })
})

describe('splitTxtChapters', () => {
  test('splits on chapter headings', () => {
    const chapters = splitTxtChapters('第一章 開始\n\n內容一。\n\n第二章 繼續\n\n內容二。\n\n尾聲\n\n結束。')
    expect(chapters.map((c) => c.title)).toEqual(['第一章 開始', '第二章 繼續', '尾聲'])
    expect(chapters[0].paragraphs).toEqual(['內容一。'])
    expect(chapters[2].paragraphs).toEqual(['結束。'])
  })

  test('handles single-newline paragraphs and a heading followed directly by text', () => {
    const chapters = splitTxtChapters(
      '第一章 開始\n第一段。\n第二段。\n第二章 繼續\n內容一。\n\n第三章 結尾\n內容二。',
    )
    expect(chapters.map((c) => c.title)).toEqual(['第一章 開始', '第二章 繼續', '第三章 結尾'])
    expect(chapters[0].paragraphs).toEqual(['第一段。', '第二段。'])
    expect(chapters[1].paragraphs).toEqual(['內容一。'])
  })

  test('chunks long heading-less text', () => {
    const paras = Array.from({ length: 200 }, (_, i) => `第${i}段內容。`)
    const chapters = splitTxtChapters(paras.join('\n\n'))
    expect(chapters.length).toBe(2)
    expect(chapters[0].paragraphs).toHaveLength(150)
  })
})

describe('convertTxtToEpub', () => {
  test('produces a readable EPUB zip', async () => {
    const blob = await convertTxtToEpub(
      new Blob(['第一章 開始\n\n內容一。'], { type: 'text/plain' }),
      '我的小說',
    )
    const zip = await JSZip.loadAsync(await blob.arrayBuffer())
    expect(zip.file('[Content_Types].xml')).not.toBeNull()
    const opf = zip.file('OEBPS/content.opf')
    expect(opf).not.toBeNull()
    const opfText = await opf!.async('string')
    const xhtmlName = /href="([^"]+\.xhtml)"/.exec(opfText)?.[1]
    expect(xhtmlName).toBeTruthy()
    const xhtml = await zip.file('OEBPS/' + xhtmlName)!.async('string')
    expect(xhtml).toContain('內容一。')
    expect(xhtml).toContain('第一章 開始')
  })

  test('strips XML-illegal control characters so the generated XHTML parses', async () => {
    const blob = await convertTxtToEpub(
      new Blob(['第一章 開始\n\n內\u0007容一。\f第二段\u0007。'], { type: 'text/plain' }),
      '控制字元\u0007測試',
    )
    const zip = await JSZip.loadAsync(await blob.arrayBuffer())
    const opf = await zip.file('OEBPS/content.opf')!.async('string')
    const xhtmlName = /href="([^"]+\.xhtml)"/.exec(opf)?.[1]!
    const xhtml = await zip.file('OEBPS/' + xhtmlName)!.async('string')
    expect(xhtml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/)
    expect(xhtml).toContain('內容一。')
    const doc = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml')
    expect(doc.getElementsByTagName('parsererror').length).toBe(0)
    expect(doc.documentElement.textContent).toContain('內容一。')
  })
})
