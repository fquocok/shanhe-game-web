// data/looks.js — Stage C1：四層外觀資料（整合藍圖 4.2）。衣服、表情是清單，不寫死在程式裡。
// 層序（由下往上）：身體 body → 衣服 clothes → 表情 face → 飾品 acc；兵器另走 prop（先用向量墨線）。
// 圖檔規格：web/assets/fig/<層>/<名稱>.png。只有列在 AVAILABLE_LAYERS 的圖才會被載入（避免對不存在的檔發請求）；
// 目前一張都還沒有（yubi 的圖在 Yuki 審過、安安點頭之前不開），所以全部人退回現有墨線火柴人。
// 純資料：不 import 空間層或時間層。
export const LAYER_ORDER = Object.freeze(['body', 'clothes', 'face', 'acc']);
export const FIG_ROOT = 'assets/fig';
/** 已經交付的圖層檔（相對 web/）。新增圖時把路徑加進來即可。 */
export const AVAILABLE_LAYERS = Object.freeze([]);

const L = (id, prop, palette, extra = {}) => ({
  appearance_id: 'look:' + id,
  skeleton: 'shanhe-rig-v1',
  layers: {
    body: { ref: 'body:' + id },
    clothes: { ref: 'clothes:' + id },
    face: { default: '平常', set: ['平常', '害怕', '專心', '笑'] },
    acc: extra.acc ?? [],
  },
  prop,
  palette_hint: { primary: palette, secondary: null },
});

export const LOOK_DEFS = Object.freeze({
  chu6: L('chu6', 'pole', '#3f8f78'),
  laoba: L('laoba', 'staff', '#3f8f78'),
  daoke: L('daoke', 'blade', '#3f8f78'),
  husan: L('husan', 'blade', '#3f8f78'),
  huoping: L('huoping', 'blade', '#3f8f78'),
  ahe: L('ahe', 'none', '#b0703a', { acc: [{ ref: 'acc:ahe_bundle', slot: 'waist' }] }),
  jiang: L('jiang', 'bar', '#4a4658'),
  'pole-escort': L('pole_escort', 'pole', '#3f8f78'),
});
