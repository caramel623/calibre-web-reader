import JSZip from 'jszip'

export interface TxtChapter {
  title: string
  paragraphs: string[]
}

export function decodeTxt(bytes: Uint8Array): string {
  for (const enc of ['utf-8', 'big5', 'gbk']) {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(bytes)
    } catch {
      // try next encoding
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

const HEADING =
  /^(第[一二三四五六七八九十百千零〇0-9]+[章回節卷話篇集](\s.*|[:：].*)?|序章(\s.*)?|序幕(\s.*)?|終章(\s.*)?|尾聲|後記|番外.*|Chapter\s+.*|EX\d+.*)$/

export function splitTxtChapters(text: string): TxtChapter[] {
  // One non-empty line = one paragraph; any standing-alone heading line opens
  // a chapter, whether or not blank lines surround it.
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
  const chapters: TxtChapter[] = []
  let cur: TxtChapter | null = null
  for (const line of lines) {
    if (!line) continue
    if (HEADING.test(line)) {
      cur = { title: line, paragraphs: [] }
      chapters.push(cur)
      continue
    }
    if (!cur) {
      cur = { title: '內文', paragraphs: [] }
      chapters.push(cur)
    }
    cur.paragraphs.push(line)
  }
  if (!chapters.length) return [{ title: '內文', paragraphs: [] }]
  const out: TxtChapter[] = []
  for (const ch of chapters) {
    if (ch.paragraphs.length <= 150) {
      out.push(ch)
      continue
    }
    for (let i = 0; i < ch.paragraphs.length; i += 150) {
      out.push({
        title: i === 0 ? ch.title : `${ch.title} ${Math.floor(i / 150) + 1}`,
        paragraphs: ch.paragraphs.slice(i, i + 150),
      })
    }
  }
  return out
}

// Drop XML 1.0 illegal control characters first: they are unrepresentable even
// escaped and would make the generated XHTML unparseable.
const escXml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

export async function convertTxtToEpub(blob: Blob, title: string): Promise<Blob> {
  const text = decodeTxt(new Uint8Array(await blob.arrayBuffer()))
  const chapters = splitTxtChapters(text)
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  )
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xhtml" ContentType="application/xhtml+xml"/><Default Extension="opf" ContentType="application/oebps-package+xml"/><Default Extension="ncx" ContentType="application/x-dtbncx+xml"/></Types>`,
  )
  const manifestItems = chapters
    .map((_, i) => `<item id="chap${i}" href="chap${i}.xhtml" media-type="application/xhtml+xml"/>`)
    .join('')
  const spineItems = chapters.map((_, i) => `<itemref idref="chap${i}"/>`).join('')
  const navPoints = chapters
    .map(
      (ch, i) =>
        `<navPoint id="np${i}" playOrder="${i + 1}"><navLabel><text>${escXml(ch.title)}</text></navLabel><content src="chap${i}.xhtml"/></navPoint>`,
    )
    .join('')
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:title>${escXml(title)}</dc:title><dc:language>zh-Hant</dc:language><dc:identifier id="bookid">urn:calibre-reader:txt:${Date.now()}</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${manifestItems}</manifest><spine toc="ncx">${spineItems}</spine></package>`,
  )
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head></head><docTitle><text>${escXml(title)}</text></docTitle><navMap>${navPoints}</navMap></ncx>`,
  )
  chapters.forEach((ch, i) => {
    const body = ch.paragraphs.map((p) => `<p>${escXml(p)}</p>`).join('')
    zip.file(
      `OEBPS/chap${i}.xhtml`,
      `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escXml(ch.title)}</title></head><body><h1>${escXml(ch.title)}</h1>${body}</body></html>`,
    )
  })
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' })
}
