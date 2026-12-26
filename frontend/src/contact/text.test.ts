import { describe, expect, it } from 'vitest';
import type { Fulfillment } from '../lib/contract';
import { message, notice, thread } from './testing';
import { charCount, closedText, contactFailure, eventText, NOTICE_TEXT, noticeHref, noticeMeta, noticeText, quickPhrases, senderText, threadIntro } from './text';
import type { Side } from './types';

const TZ = 'Asia/Tokyo';

describe('お知らせの文（種類 × 宛先 × 受け取り方法）', () => {
  const both = (text: string) => ({ pickup: text, delivery: text });
  const TABLE: Record<Side, Record<string, Record<Fulfillment, string>>> = {
    customer: {
      accepted: both('お店が注文を受け付けました'),
      preparing: both('調理を始めました'),
      ready: { pickup: '受け取れます。お店のカウンターへどうぞ', delivery: '品ができました' },
      picked_up: both('配達員が品を受け取りました'),
      delivering: both('配達中です'),
      delivered: both('お届けしました'),
      completed: both('お受け取りありがとうございました'),
      cancelled: both('注文は取消されました'),
      delivery_absent: both('ご不在のため、お届けできませんでした'),
      delivery_failed: both('お届けできませんでした'),
      redelivery: both('もう一度お届けします'),
      message_store: both('お店から連絡が届きました'),
      message_courier: both('配達員から連絡が届きました'),
    },
    store: {
      cancelled: both('お客さまが注文を取消しました'),
      picked_up: both('配達員が集荷しました'),
      delivering: both('配達中です'),
      delivered: both('お届けが済みました'),
      delivery_absent: both('ご不在で、お届けできませんでした'),
      delivery_failed: both('お届けできませんでした'),
      message_customer: both('お客さまから連絡が届きました'),
      message_courier: both('配達員から連絡が届きました'),
    },
    courier: {
      assigned: both('配達が割り当てられました'),
      cancelled: both('注文が取消されました'),
      message_customer: both('お客さまから連絡が届きました'),
      message_store: both('店から連絡が届きました'),
    },
  };
  const rows = (Object.keys(TABLE) as Side[]).flatMap((side) => Object.entries(TABLE[side]).flatMap(([kind, t]) => (['pickup', 'delivery'] as const).map((f) => [side, kind, f, t[f]] as const)));

  it.each(rows)('%s・%s・%s → %s', (side, kind, fulfillment, text) => {
    expect(noticeText(side, kind, fulfillment)).toBe(text);
  });

  it('表は、約束の種類の全部（余りも漏れも無い）。知らない種類は、固定の文にする', () => {
    for (const side of ['customer', 'store', 'courier'] as const) expect(Object.keys(NOTICE_TEXT[side]).sort()).toEqual(Object.keys(TABLE[side]).sort());
    expect(noticeText('store', 'unknown_kind', 'pickup')).toBe('注文に動きがありました');
  });

  it('番号と日時: 今日は「今日」、別の日は日付。顧客の宅配だけ「受付番号」', () => {
    const now = Date.parse('2026-12-26T06:10:00Z'); // 店の時刻で 12/26 15:10
    expect(noticeMeta('customer', notice({ at: '2026-12-26T06:06:00Z' }), now, TZ)).toBe('受付番号 14・今日 15:06');
    expect(noticeMeta('customer', notice({ at: '2026-12-24T23:47:00Z', order: { pickup_no: 8, fulfillment: 'pickup' } }), now, TZ)).toBe('受け取り番号 8・12/25 08:47');
    expect(noticeMeta('store', notice(), now, TZ)).toBe('受け取り番号 14・今日 14:49');
    // 日付は店の時間帯で決める（UTC では前の日）
    expect(noticeMeta('courier', notice({ at: '2026-12-25T15:30:00Z' }), now, TZ)).toBe('受け取り番号 14・今日 00:30');
  });

  it('押したときの行き先', () => {
    expect(noticeHref('customer', notice({ kind: 'ready' }))).toBe('/orders/K7M2Q9XD');
    expect(noticeHref('customer', notice({ kind: 'message_store' }))).toBe('/orders/K7M2Q9XD#contact');
    expect(noticeHref('store', notice({ kind: 'cancelled' }))).toBe('/staff/orders/K7M2Q9XD');
    expect(noticeHref('courier', notice({ kind: 'message_store' }))).toBe('/staff/courier?contact=K7M2Q9XD');
    expect(noticeHref('courier', notice({ kind: 'assigned' }))).toBe('/staff/courier');
  });
});

describe('連絡の文', () => {
  it('時系列の状態: 顧客と、店・配達員で文を分ける。店頭の準備完了は、受け取りの案内にする', () => {
    expect(eventText('customer', 'accepted', 'delivery')).toBe('お店が注文を受け付けました');
    expect(eventText('store', 'accepted', 'delivery')).toBe('注文を受け付けました');
    expect(eventText('courier', 'picked_up', 'delivery')).toBe('配達員が集荷しました');
    expect(eventText('customer', 'ready', 'pickup')).toBe('受け取れます。お店のカウンターへどうぞ');
    expect(eventText('customer', 'ready', 'delivery')).toBe('品ができました');
    expect(eventText('store', 'unknown', 'delivery')).toBeNull();
  });

  it.each([
    ['customer', message({ mine: true }), 'あなた'],
    ['customer', message({ from: 'store', name: '居住区本店' }), 'お店（居住区本店）'],
    ['customer', message({ from: 'courier', name: 'ナディア' }), '配達員（ナディア）'],
    ['store', message(), 'お客さま'],
    ['store', message({ from: 'store', mine: true, name: '居住区本店' }), '居住区本店（自分の店）'],
    ['store', message({ from: 'courier', name: 'ナディア' }), '配達員（ナディア）'],
    ['courier', message({ from: 'store', name: '居住区本店' }), '居住区本店'],
    ['courier', message({ from: 'courier', mine: true, name: 'ナディア' }), 'あなた'],
    ['courier', message({ from: 'courier', mine: false, name: 'ラシード' }), '配達員（ラシード）'],
  ] as const)('%s から見た書いた人（%#）', (side, m, text) => {
    expect(senderText(side, m)).toBe(text);
  });

  it('よく使う文: 店頭の注文には、配達の文を出さない', () => {
    expect(quickPhrases('customer', 'delivery')).toEqual(['いまどのあたりですか', '着いたら、連絡をください', '少し遅れても大丈夫です']);
    expect(quickPhrases('customer', 'pickup')).toEqual(['少し遅れても大丈夫です']);
    expect(quickPhrases('store', 'delivery')).toEqual(['確認して、ご連絡します', 'いま作っています。少しお待ちください', '配達員に伝えました']);
    expect(quickPhrases('store', 'pickup')).toEqual(['確認して、ご連絡します', 'いま作っています。少しお待ちください']);
    expect(quickPhrases('courier', 'delivery')).toEqual(['あと 10 分ほどで着きます', '着きました。お願いします', '入口が分かりません', '少し遅れます']);
  });

  it('見出しと届く先: 店頭の注文では、配達員に触れない', () => {
    expect(threadIntro('customer', 'delivery').title).toBe('お店・配達員との連絡');
    expect(threadIntro('customer', 'pickup')).toEqual({ title: 'お店との連絡', note: 'お店に届きます。' });
    expect(threadIntro('store', 'pickup').title).toBe('お客さまとの連絡');
    expect(threadIntro('courier', 'delivery', '居住区本店').note).toContain('居住区本店に届きます');
  });

  it('送れない注文: 理由と、いつまで見られるか。連絡が無ければ、期限は出さない', () => {
    const closed = { blocked: 'closed', visible_until: '2027-01-25T06:16:00Z' } as const;
    expect(closedText(thread(closed), 'delivery', TZ)).toEqual({ title: 'お届けが済んだので、連絡は送れません', detail: 'これまでの連絡は、1/25 まで見られます。' });
    expect(closedText(thread({ ...closed, items: [] }), 'pickup', TZ)).toEqual({ title: 'お渡しが済んだので、連絡は送れません', detail: null });
    expect(closedText(thread({ ...closed, items: [{ type: 'event', status: 'cancelled', at: '2026-12-26T06:16:00Z' }] }), 'delivery', TZ).title).toBe('注文が取消されたので、連絡は送れません');
    expect(closedText(thread({ blocked: 'unpaid' }), 'pickup', TZ)).toEqual({ title: 'お支払いが済むと、連絡を送れます', detail: null });
  });

  it('文字数は、コードポイントで数える（絵文字は 1 文字）', () => {
    expect(charCount('あ😀い')).toBe(3);
  });

  it('失敗の文は、code から選ぶ（API の message は出さない）', () => {
    const fail = (status: number, code: string) => contactFailure({ status, error: { code, message: 'SECRET' } });
    const cases = [fail(409, 'thread_closed'), fail(429, 'too_many_messages'), fail(422, 'invalid_input'), fail(404, 'not_found'), fail(401, 'unauthorized'), fail(500, 'boom'), fail(0, 'unreachable')];
    expect(cases.map((c) => c.kind)).toEqual(['conflict', 'invalid', 'invalid', 'not_found', 'unauthorized', 'error', 'unreachable']);
    expect(cases.some((c) => c.message.includes('SECRET'))).toBe(false);
    expect(fail(409, 'thread_closed').message).toContain('もう連絡を送れません');
  });
});
