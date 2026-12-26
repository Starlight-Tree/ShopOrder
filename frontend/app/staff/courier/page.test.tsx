import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CourierBoard } from '../../../src/components/courier/CourierBoard';
import { thread } from '../../../src/contact/testing';
import { delivery } from '../../../src/lib/staff/courier-test-fixtures';
import { MSG } from '../../../src/lib/staff/messages';
import { staffUser } from '../../../src/lib/staff/test-fixtures';
import CourierPage from './page';

const mocks = vi.hoisted(() => ({ requireStaff: vi.fn(), load: vi.fn(), loadThread: vi.fn(), redirect: vi.fn() }));
vi.mock('../../../src/lib/staff/session', () => ({ requireStaff: mocks.requireStaff }));
vi.mock('../../../src/lib/staff/courier-loaders', () => ({ loadCourierDeliveries: mocks.load }));
vi.mock('../../../src/contact/api', () => ({ loadThread: mocks.loadThread }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('./actions', () => ({ courierAction: vi.fn(), sendMessageAction: vi.fn() }));

const noParams = { searchParams: Promise.resolve({}) };

beforeEach(() => {
  mocks.requireStaff.mockReset();
  mocks.load.mockReset();
  mocks.loadThread.mockReset();
  mocks.redirect.mockReset().mockImplementation((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  });
  vi.unstubAllEnvs();
});

const as = (role: 'staff' | 'manager' | 'courier') => ({ token: 'tok-1', staff: staffUser({ role, name: 'ラシード' }) });

/** page が返す要素の木から、CourierBoard の要素を探す（描画せず、渡す props を確かめる） */
function findBoard(node: ReactNode): ReactElement<ComponentProps<typeof CourierBoard>> {
  if (isValidElement(node)) {
    if (node.type === CourierBoard) return node as ReactElement<ComponentProps<typeof CourierBoard>>;
    const children = (node.props as { children?: ReactNode }).children;
    for (const child of Array.isArray(children) ? children : [children]) {
      try {
        return findBoard(child);
      } catch {
        /* 次の子を探す */
      }
    }
  }
  throw new Error('CourierBoard が見つからない');
}
const renderPage = async (params: Record<string, string> = {}) => findBoard(await CourierPage({ searchParams: Promise.resolve(params) })).props;

describe('/staff/courier の page: 門（layout は画面の移動で再実行されないので、page でも確かめる）', () => {
  it('配達員でなければ（スタッフ・店長）、一覧を取らずに /staff へ', async () => {
    for (const role of ['staff', 'manager'] as const) {
      mocks.requireStaff.mockResolvedValue(as(role));
      await expect(CourierPage(noParams)).rejects.toThrow(/^REDIRECT:\/staff$/);
    }
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('一覧が 401 なら、Cookie を消す経路（/staff/expired）へ', async () => {
    mocks.requireStaff.mockResolvedValue(as('courier'));
    mocks.load.mockResolvedValue({ state: 'unauthorized' });
    await expect(CourierPage(noParams)).rejects.toThrow('REDIRECT:/staff/expired');
  });

  it('requireStaff 自身のリダイレクト（Cookie なし・認証切れ）は、そのまま通す', async () => {
    mocks.requireStaff.mockImplementation(async () => {
      throw new Error('REDIRECT:/staff/login');
    });
    await expect(CourierPage(noParams)).rejects.toThrow('REDIRECT:/staff/login');
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

describe('/staff/courier の page: 一覧と、失敗の文の選び分け', () => {
  it('取れたら、配達員のトークンで取った一覧を渡す。時差は環境変数（既定 +9）', async () => {
    mocks.requireStaff.mockResolvedValue(as('courier'));
    const list = [delivery()];
    mocks.load.mockResolvedValue({ state: 'ok', data: list });
    const props = await renderPage();
    expect(mocks.load).toHaveBeenCalledWith('tok-1');
    expect(props.deliveries).toBe(list);
    expect(props.offsetHours).toBe(9);
    expect(Number.isFinite(Date.parse(props.now))).toBe(true);

    vi.stubEnv('LOCAL_UTC_OFFSET_HOURS', '0');
    expect((await renderPage()).offsetHours).toBe(0);
    vi.stubEnv('LOCAL_UTC_OFFSET_HOURS', 'abc');
    expect((await renderPage()).offsetHours).toBe(9); // 読めなければ既定
  });

  it('権限なし（403）: 一覧なし・「権限がありません」の文', async () => {
    mocks.requireStaff.mockResolvedValue(as('courier'));
    mocks.load.mockResolvedValue({ state: 'forbidden' });
    expect(await renderPage()).toMatchObject({ deliveries: null, errorMessage: MSG.forbidden });
  });

  it('API に接続できない: 一覧なし・「接続できません」の文。それ以外の失敗（5xx など）は、固定の文', async () => {
    mocks.requireStaff.mockResolvedValue(as('courier'));
    mocks.load.mockResolvedValue({ state: 'error', unreachable: true });
    expect(await renderPage()).toMatchObject({ deliveries: null, errorMessage: MSG.unreachable });
    mocks.load.mockResolvedValue({ state: 'error', unreachable: false });
    expect(await renderPage()).toMatchObject({ deliveries: null, errorMessage: MSG.generic });
  });

  it('API に聞けない（requireStaff が null）: 画面は残し、一覧なし・「接続できません」の文。一覧は取りに行かない', async () => {
    mocks.requireStaff.mockResolvedValue(null);
    expect(await renderPage()).toMatchObject({ deliveries: null, errorMessage: MSG.unreachable });
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

describe('/staff/courier の page: 連絡（?contact=）', () => {
  beforeEach(() => {
    mocks.requireStaff.mockResolvedValue(as('courier'));
    mocks.load.mockResolvedValue({ state: 'ok', data: [delivery()] });
  });

  it('開いている 1 件の分だけ、配達員のトークンで読む。指定が無い・形が違うときは読まない', async () => {
    mocks.loadThread.mockResolvedValue({ state: 'ok', data: thread() });
    expect((await renderPage({ contact: 'K7M2Q9XD' })).contact).toEqual({ publicId: 'K7M2Q9XD', thread: thread(), gone: false });
    expect(mocks.loadThread).toHaveBeenCalledTimes(1);
    expect(mocks.loadThread).toHaveBeenCalledWith({ side: 'courier', staffToken: 'tok-1' }, 'K7M2Q9XD');
    expect((await renderPage()).contact).toBeNull();
    expect((await renderPage({ contact: '../orders' })).contact).toBeNull();
    expect(mocks.loadThread).toHaveBeenCalledTimes(1);
  });

  it('連絡だけが読めなくても（接続できない・5xx）、配達の一覧は出し、欄は開いたままにする。担当を外れたとは扱わない', async () => {
    for (const unreachable of [true, false]) {
      mocks.loadThread.mockResolvedValue({ state: 'error', unreachable });
      expect(await renderPage({ contact: 'K7M2Q9XD' })).toMatchObject({ deliveries: [delivery()], contact: { publicId: 'K7M2Q9XD', thread: null, gone: false } });
    }
    mocks.requireStaff.mockResolvedValue(null); // API に聞けない
    expect(await renderPage({ contact: 'K7M2Q9XD' })).toMatchObject({ deliveries: null, contact: { publicId: 'K7M2Q9XD', thread: null, gone: false } });
  });

  it('担当を外れた・終わった配達（404）は、その印を付けて渡す。配達の一覧は出す', async () => {
    mocks.loadThread.mockResolvedValue({ state: 'missing' });
    expect(await renderPage({ contact: 'K7M2Q9XD' })).toMatchObject({ deliveries: [delivery()], contact: { publicId: 'K7M2Q9XD', thread: null, gone: true } });
  });
});
