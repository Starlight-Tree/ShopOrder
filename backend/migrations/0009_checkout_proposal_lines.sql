-- 確定の許可証（checkout_proposals）に、行の控え（変種 ID・数量・単価）を足す。確定のとき、今のメニューの値で作った行と照合する。
-- 合計だけの照合では、行の価格が打ち消し合って変わったとき（片方が上がり、もう片方が同じだけ下がる）に、顧客が見ていない単価で確定できた。
-- 形は [{"variant_id": 7, "qty": 2, "unit_price_lumi": 450}, …]（カートの行の順）。NULL は、この列を足す前に作られた許可証で、確定では無効（proposal_stale）として扱う。
-- ロック: checkout_proposals に、列を足す一瞬だけ ACCESS EXCLUSIVE（既定値の無い列なので、行は書き換えない）。個人情報: 無い。
ALTER TABLE checkout_proposals ADD COLUMN lines jsonb;
