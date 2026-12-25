-- 確定の許可証（checkout_proposals）に、出どころ（画面 screen / チャット chat）を足す。確定した注文の orders.source に写す。
-- これまでは、チャットの確認カードから確定した注文も screen になっていた（docs/chat.md）。
-- ロック: checkout_proposals に、列を足す一瞬だけ ACCESS EXCLUSIVE（既定値は定数なので、行は書き換えない）。権限は表ごとなので、足さない（0012）。個人情報: 無い。
ALTER TABLE checkout_proposals ADD COLUMN source text NOT NULL DEFAULT 'screen' CHECK (source IN ('screen', 'chat'));
