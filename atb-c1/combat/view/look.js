// view/look.js — Stage C1：四層外觀解析（body／clothes／face／acc，另有可選的 prop）＋向量後備（整合藍圖 4.1、4.4）。
// 規則：缺任何一層（沒列在 AVAILABLE_LAYERS、或載入失敗）→ 這個人整個退回現有墨線火柴人；不破圖、不發 404 請求、不報錯。
// 不 import 時間層（view 不碰 timeline）。Image 由呼叫端注入（測試可在 Node 跑）。
import { LAYER_ORDER, FIG_ROOT, AVAILABLE_LAYERS, LOOK_DEFS } from '../data/looks.js';

const nameOf = (ref) => String(ref ?? '').split(':').pop();
/** 一套外觀需要的圖檔（依層序）。 */
export function layerFiles(lookDef, root = FIG_ROOT) {
  if (!lookDef?.layers) return [];
  const id = nameOf(lookDef.appearance_id);
  const L = lookDef.layers;
  const out = [];
  for (const slot of LAYER_ORDER) {
    if (slot === 'body' || slot === 'clothes') out.push({ slot, src: root + '/' + slot + '/' + nameOf(L[slot]?.ref) + '.png', required: true });
    else if (slot === 'face') out.push({ slot, src: root + '/face/' + id + '.png', required: true });
    else for (const a of L.acc ?? []) out.push({ slot: 'acc', src: root + '/acc/' + nameOf(a.ref) + '.png', required: true, at: a.slot });
  }
  return out;
}

/** 解析：全部必要層都已交付才走 layered，否則 vector（並列出缺哪幾層，給開發頻道看）。 */
export function resolveLook(lookDef, available = AVAILABLE_LAYERS, root = FIG_ROOT) {
  if (!lookDef) return { mode: 'vector', appearance_id: null, missing: ['look'], layers: [] };
  const have = new Set(available);
  const files = layerFiles(lookDef, root);
  const missing = files.filter((f) => f.required && !have.has(f.src)).map((f) => f.slot);
  const prop = root + '/prop/' + nameOf(lookDef.prop) + '.png';
  if (!files.length || missing.length) return { mode: 'vector', appearance_id: lookDef.appearance_id, missing, layers: [] };
  return { mode: 'layered', appearance_id: lookDef.appearance_id, missing: [], layers: files, prop: have.has(prop) ? prop : null };
}
export const resolveLookFor = (unitId, available, root) => resolveLook(LOOK_DEFS[unitId] ?? null, available, root);

/**
 * 載入圖層。createImage() 回傳類似 HTMLImageElement 的物件（有 onload／onerror／src）。
 * 任何一層失敗 → look.mode 改成 'vector'（整個人退回墨線），回傳的 Promise 一律 resolve，不丟錯。
 */
export function loadLook(look, { createImage, base = '' } = {}) {
  if (!look || look.mode !== 'layered' || typeof createImage !== 'function') return Promise.resolve(look);
  const srcs = [...look.layers.map((l) => l.src), ...(look.prop ? [look.prop] : [])];
  look.images = [];
  look.state = 'loading';
  return Promise.all(srcs.map((src) => new Promise((res) => {
    const img = createImage();
    img.onload = () => res(true);
    img.onerror = () => res(false);
    look.images.push(img);
    img.src = base + src;
  }))).then((oks) => {
    if (oks.every(Boolean)) look.state = 'ready';
    else { look.state = 'failed'; look.mode = 'vector'; look.images = []; }
    return look;
  });
}

/** 畫圖前檢查：layered 而且每一層都真的載好了。 */
export const layersReady = (look) => !!look && look.mode === 'layered' && look.state === 'ready' && Array.isArray(look.images) && look.images.length > 0
  && look.images.every((i) => i.complete !== false && (i.naturalWidth ?? 1) > 0);
