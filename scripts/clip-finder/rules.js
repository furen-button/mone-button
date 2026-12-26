// カテゴリごとの探し方。pattern は DuckDB（RE2）と JS の両方で使うので、先読みなどは書かない。
// minUsers: 30 秒の間にその語を書いた人数の下限。exclude に合うメッセージは数えない。
// 「世界」「やられ」「あいさつ」は、チャットに決まった語が出ないので対象外（やられは npm run yarare）。
export const RULES = [
  { category: 'ガハハ', pattern: 'ガハハ|がはは|ｶﾞﾊﾊ', exclude: '勝ったな|風呂|スタンプ', minUsers: 5 },
  { category: '異議あり', pattern: '(ｲｷﾞｬ|イギャ|いぎゃ)[^ 　]{0,8}(ﾘ|リ|り)', minUsers: 5 },
  { category: '侍', pattern: '侍|ざむらい', exclude: '侍ら|侍り|七人の侍', minUsers: 4 },
  { category: '然るべき機関', pattern: '(然る|しかる)べき(機関|組織|施設|所|ところ)', minUsers: 3 },
  { category: 'へんたい', pattern: '変態|へんたい|ヘンタイ|ﾍﾝﾀｲ', minUsers: 5 },
  { category: '鎌足', pattern: '鎌足', minUsers: 4 },
  { category: '委員長配慮', pattern: '委員長.{0,3}(配慮|対策)', minUsers: 1 },
  { category: 'お歌', pattern: 'お?歌(助|たす)か|おうた(助|たす)か|(なん|何|なに)(だ|の)?(その|この)?(お歌|歌)|の歌(w|ｗ|草|？|!|！|$)|鼻歌', exclude: '歌枠|歌声|歌姫|歌い方|の歌好き', minUsers: 3 },
  { category: '笑い声', pattern: '笑い方|笑い声', minUsers: 4 },
  { category: '即落ち', pattern: '即落ち|即堕ち|フラグ回収', minUsers: 5 },
  // 手に入らなかったもの・できなかったことを「別にいらない」と言う負け惜しみ。書く人が少ないので 1 人から拾う。
  { category: 'すっぱいぶどう', pattern: '(すっぱ|酸っぱ|スッパ)[いイ]?.{0,3}(ぶどう|ブドウ|葡萄)|(ぶどう|ブドウ|葡萄).{0,6}(すっぱ|酸っぱ|スッパ)|イソップ', exclude: 'ご用心|お菓子', minUsers: 1 },
  // 誕生日のリスナーに「お誕生日おめでとう」と歌い、「1 年〇〇が頭から離れない呪いにかかりました」と続ける定番ネタ。チャットは「呪い定期」「呪いやめてね」と返す。
  { category: 'お誕生日', pattern: '呪い|誕生日.{0,6}(の歌|ソング)', exclude: '呪術|呪文|呪物|歌枠', minUsers: 5 },
];
