import type { Side } from './types';

type Skin = { primary: string; secondary: string; bell: string; srOnly: string; error: string };

/** 部品は 3 者で同じ。ボタンなどの見た目だけ、それぞれの画面の CSS に合わせる */
export const SKIN: Record<Side, Skin> = {
  customer: { primary: 'shop-btn shop-btn-primary', secondary: 'shop-btn shop-btn-secondary', bell: 'shop-nav-link', srOnly: 'shop-sr-only', error: 'shop-msg shop-msg-error' },
  store: { primary: 'st-btn st-btn-primary', secondary: 'st-btn st-btn-secondary', bell: 'st-btn st-btn-secondary', srOnly: 'sr-only', error: 'st-field-error' },
  courier: { primary: 'st-btn st-btn-primary cr-btn', secondary: 'st-btn st-btn-secondary cr-btn', bell: 'st-btn st-btn-secondary cr-btn cr-btn-small', srOnly: 'sr-only', error: 'st-field-error' },
};
