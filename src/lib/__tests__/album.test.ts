/**
 * دور ۳۸ — تست بافر آلبوم (media_group_id)
 * سناریوها: پاس‌تروی تک‌رسانه، تجمیع اعضای هم‌گروه، کپشن از عضو دوم،
 * سقف ۱۰ عضو، بسته‌شدن پنجره و تحویل update تجمیعی.
 */
import { describe, expect, test } from 'bun:test'
import { absorbAlbum, openAlbumBuffers } from '../album-buffer'
import type { TelegramUpdate } from '../telegram'

function mkUpdate(opts: {
  updateId: number
  messageId: number
  mediaGroupId?: string
  text?: string
  withMedia?: boolean
}): TelegramUpdate {
  return {
    updateId: opts.updateId,
    chatId: '100',
    chatName: 'تست',
    text: opts.text || '',
    messageId: opts.messageId,
    mediaGroupId: opts.mediaGroupId,
    ...(opts.withMedia === false
      ? {}
      : {
          media: { fileId: `file-${opts.messageId}`, kind: 'photo' as const },
        }),
  }
}

describe('دور ۳۸ — بافر آلبوم', () => {
  test('تک‌رسانه بدون media_group_id عیناً پاس می‌شود', () => {
    const u = mkUpdate({ updateId: 1, messageId: 11 })
    const out = absorbAlbum(u, async () => {})
    expect(out).toBe(u)
    expect(openAlbumBuffers()).toBe(0)
  })

  test('اعضای هم‌گروه جمع می‌شوند؛ فقط آخرین تحویل داده می‌شود', async () => {
    const delivered: TelegramUpdate[] = []
    // عضو اول — بافر می‌شود
    const a = absorbAlbum(mkUpdate({ updateId: 2, messageId: 21, mediaGroupId: 'g1' }), async (m) => delivered.push(m))
    expect(a).toBeNull()
    expect(openAlbumBuffers()).toBe(1)
    // عضو دوم
    const b = absorbAlbum(mkUpdate({ updateId: 3, messageId: 22, mediaGroupId: 'g1' }), async (m) => delivered.push(m))
    expect(b).toBeNull()
    // عضو سوم
    const c = absorbAlbum(mkUpdate({ updateId: 4, messageId: 23, mediaGroupId: 'g1' }), async (m) => delivered.push(m))
    expect(c).toBeNull()
    expect(openAlbumBuffers()).toBe(1)
    // هنوز پنجره باز است — چیزی تحویل نشده
    expect(delivered).toHaveLength(0)
    // صبر برای بسته‌شدن پنجره (۱.۵ ثانیه + حاشیه)
    await new Promise((r) => setTimeout(r, 1900))
    expect(openAlbumBuffers()).toBe(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0].albumMedia).toHaveLength(3)
    expect(delivered[0].albumMedia?.map((m) => m.messageId)).toEqual([21, 22, 23])
    // کپشنی نبود → albumCaptionMsgId = آخرین عضو
    expect(delivered[0].albumCaptionMsgId).toBe(23)
  })

  test('کپشن از عضو دوم می‌آید و messageId تجمیعی همان می‌شود', async () => {
    const delivered: TelegramUpdate[] = []
    absorbAlbum(mkUpdate({ updateId: 5, messageId: 31, mediaGroupId: 'g2' }), async (m) => delivered.push(m))
    absorbAlbum(mkUpdate({ updateId: 6, messageId: 32, mediaGroupId: 'g2', text: 'کپشن آلبوم' }), async (m) => delivered.push(m))
    await new Promise((r) => setTimeout(r, 1900))
    expect(delivered).toHaveLength(1)
    expect(delivered[0].text).toBe('کپشن آلبوم')
    expect(delivered[0].albumCaptionMsgId).toBe(32)
    // srcMsgId کلید ویرایش = پیام کپشن‌دار
    expect(delivered[0].messageId).toBe(32)
  })

  test('سقف ۱۰ عضو — اعضای بیشتر از سقف در albumMedia نمی‌نشینند', async () => {
    const delivered: TelegramUpdate[] = []
    for (let i = 0; i < 13; i++) {
      absorbAlbum(mkUpdate({ updateId: 100 + i, messageId: 200 + i, mediaGroupId: 'g3' }), async (m) => delivered.push(m))
    }
    await new Promise((r) => setTimeout(r, 1900))
    expect(delivered).toHaveLength(1)
    expect(delivered[0].albumMedia?.length).toBe(10)
  })

  test('گروه‌های مختلف هم‌زمان بافرهای جدا می‌گیرند', async () => {
    const delivered: TelegramUpdate[] = []
    absorbAlbum(mkUpdate({ updateId: 200, messageId: 301, mediaGroupId: 'gA' }), async (m) => delivered.push(m))
    absorbAlbum(mkUpdate({ updateId: 201, messageId: 401, mediaGroupId: 'gB' }), async (m) => delivered.push(m))
    expect(openAlbumBuffers()).toBe(2)
    await new Promise((r) => setTimeout(r, 1900))
    expect(openAlbumBuffers()).toBe(0)
    expect(delivered).toHaveLength(2)
    const ids = delivered.map((d) => d.mediaGroupId).sort()
    expect(ids).toEqual(['gA', 'gB'])
  })
})
