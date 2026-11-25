import { GS_META } from './gsmeta';
import { gsAcc, gsOutfit, type GsAccessory, type GsLook } from './gsdata';
import { peekSprite } from './spritekit';

export const GS_W = 320;
export const GS_H = 440;

type Img = HTMLImageElement | HTMLCanvasElement;
type Box = { x: number; y: number; w: number; h: number };

const urls = new Map<string, string>();
const skins = new Map<string, HTMLCanvasElement>();

const bodyFile = (id: string) => `sprites/gs/bodies/${id}.png`;
const headFile = (id: string, part = '') => `sprites/gs/heads/${id}${part}.png`;
const accFile = (id: string) => `sprites/gs/acc/${id}.png`;
const shoeFile = (id: string, part = '') => `sprites/gs/shoes/${id}${part}.png`;

type ShoeMeta = { w: number; h: number; cx: number; top: number; ref: readonly number[] };
/** Feet on a body: [cx, floor] when a long gown hides them, else [cx, floor, cut, legX0, legX1, bareLeg]. */
type FeetMeta = { hidden?: number; f: readonly (readonly number[])[]; ref?: readonly number[] };

const shoeMeta = (id: string) => (GS_META.shoes as Record<string, ShoeMeta>)[id];
const feetMeta = (id: string) => (GS_META.feet as Record<string, FeetMeta>)[id];

/** The pair of shoes in a look, if any. */
export function lookShoes(look: Pick<GsLook, 'acc'>): string | undefined {
  return look.acc.find((id) => gsAcc(id)?.slot === 'feet');
}

export function lookFiles(look: Pick<GsLook, 'outfit' | 'hair' | 'acc'>): string[] {
  const shoes = lookShoes(look);
  const bare = shoes && !feetMeta(look.outfit)?.hidden;
  return [
    bodyFile(look.outfit),
    bodyFile(`${look.outfit}.skin`),
    ...(bare ? [bodyFile(`${look.outfit}.bare`), bodyFile(`${look.outfit}.bare.skin`)] : []),
    headFile(look.hair),
    headFile(look.hair, '.back'),
    headFile(look.hair, '.skin'),
    ...look.acc.filter((id) => id !== shoes).map(accFile),
    ...(shoes ? [shoeFile(shoes), shoeFile(shoes, '.skin')] : []),
  ];
}

export function accFileOf(id: string): string {
  return gsAcc(id)?.slot === 'feet' ? shoeFile(id) : accFile(id);
}

export function shoeFilesOf(id: string): string[] {
  return [shoeFile(id), shoeFile(id, '.skin')];
}

function shoeImg(id: string, tone: string): Img | null {
  return skinned(shoeFile(id), shoeFile(id, '.skin'), shoeMeta(id)?.ref ?? [250, 185, 119], tone);
}

function draw2(g: CanvasRenderingContext2D, img: Img, x: number, y: number, flip: boolean): void {
  if (!flip) {
    g.drawImage(img, x, y);
    return;
  }
  const { w } = size(img);
  g.save();
  g.translate(x + w, y);
  g.scale(-1, 1);
  g.drawImage(img, 0, 0);
  g.restore();
}

/**
 * Shoes replace the painted-in footwear: the body is swapped for a "bare" copy whose old shoes are
 * erased (legs or trouser legs carried down), each shoe sits on its foot, and long gowns just let the toes peek out.
 * Returns the body to draw plus painters for behind and in front of it.
 */
function shoeLayers(look: GsLook, body: Img): { body: Img; behind: (g: CanvasRenderingContext2D) => void; front: (g: CanvasRenderingContext2D) => void } {
  const none = { body, behind: () => {}, front: () => {} };
  const id = lookShoes(look);
  const sm = id ? shoeMeta(id) : undefined;
  const fm = feetMeta(look.outfit);
  if (!id || !sm || !fm) return none;
  const shoe = shoeImg(id, look.skin);
  if (!shoe) return none;
  const place = (foot: readonly number[], i: number) => {
    const flip = i === 1;
    const cx = flip ? sm.w - 1 - sm.cx : sm.cx;
    return { x: Math.round(foot[0] - cx), y: foot[1] - sm.h + 1, flip };
  };
  if (fm.hidden) {
    // A long gown: only the toes peek out under the hem.
    return {
      body,
      behind: () => {},
      front: (g) => {
        const floor = fm.f[0][1];
        g.save();
        g.beginPath();
        g.rect(0, floor - 10, GS_W, GS_H);
        g.clip();
        fm.f.forEach((foot, i) => {
          const p = place(foot, i);
          draw2(g, shoe, p.x, p.y, p.flip);
        });
        g.restore();
      },
    };
  }
  const bare = skinned(bodyFile(`${look.outfit}.bare`), bodyFile(`${look.outfit}.bare.skin`), fm.ref ?? [252, 188, 122], look.skin);
  if (!bare) return none;
  const c = document.createElement('canvas');
  c.width = GS_W;
  c.height = GS_H;
  const bg = c.getContext('2d');
  if (!bg) return none;
  bg.drawImage(bare, 0, 0);
  const spots = fm.f.map((foot, i) => {
    const p = place(foot, i);
    // The carried-down leg stops just inside the shoe's collar.
    const from = Math.max(foot[2] - 1, p.y + sm.top + 3);
    bg.clearRect(foot[3], from, foot[4] - foot[3] + 1, GS_H - from);
    return { ...p, bareLeg: foot[5] === 1 };
  });
  return {
    body: c,
    // Trousers fall over the shoe; bare legs step into it.
    behind: (g) => spots.filter((s) => !s.bareLeg).forEach((s) => draw2(g, shoe, s.x, s.y, s.flip)),
    front: (g) => spots.filter((s) => s.bareLeg).forEach((s) => draw2(g, shoe, s.x, s.y, s.flip)),
  };
}

function hexRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Repaint the skin (through its mask) in the chosen tone, keeping every shadow. */
function skinned(file: string, maskFile: string, ref: readonly number[], tone: string): Img | null {
  const key = `${file}|${tone}`;
  const hit = skins.get(key);
  if (hit) return hit;
  const base = peekSprite(file);
  const mask = peekSprite(maskFile);
  if (!base) return null;
  const c = document.createElement('canvas');
  c.width = base.naturalWidth || base.width;
  c.height = base.naturalHeight || base.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return base;
  g.drawImage(base, 0, 0);
  if (!mask) return c;
  const m = document.createElement('canvas');
  m.width = c.width;
  m.height = c.height;
  const mg = m.getContext('2d', { willReadFrequently: true });
  if (!mg) return c;
  mg.drawImage(mask, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height);
  const mk = mg.getImageData(0, 0, c.width, c.height).data;
  const [tr, tg, tb] = hexRgb(tone);
  const kr = tr / Math.max(1, ref[0]);
  const kg = tg / Math.max(1, ref[1]);
  const kb = tb / Math.max(1, ref[2]);
  const d = px.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = mk[i + 3] / 255;
    if (a <= 0.02 || d[i + 3] === 0) continue;
    const r = Math.min(255, d[i] * kr);
    const gg = Math.min(255, d[i + 1] * kg);
    const b = Math.min(255, d[i + 2] * kb);
    d[i] = d[i] + (r - d[i]) * a;
    d[i + 1] = d[i + 1] + (gg - d[i + 1]) * a;
    d[i + 2] = d[i + 2] + (b - d[i + 2]) * a;
  }
  g.putImageData(px, 0, 0);
  skins.set(key, c);
  return c;
}

function size(img: Img): { w: number; h: number } {
  if (img instanceof HTMLImageElement) return { w: img.naturalWidth || img.width, h: img.naturalHeight || img.height };
  return { w: img.width, h: img.height };
}

function bodyMeta(id: string) {
  return (GS_META.bodies as Record<string, { chin: number; cx: number; hands: readonly (readonly number[] | null)[]; ref: readonly number[] }>)[id];
}

function headMeta(id: string) {
  return (GS_META.heads as Record<string, { chin: number; cx: number; ref: readonly number[] }>)[id];
}

/** Where an accessory sits on this body. */
export function accBox(item: GsAccessory, outfit: string, img: { w: number; h: number }): Box {
  const meta = bodyMeta(outfit);
  const C = meta?.chin ?? 96;
  const X = meta?.cx ?? 160;
  const w = item.w;
  const h = (w * img.h) / img.w;
  const dx = item.dx ?? 0;
  const dy = item.dy ?? 0;
  const right = meta?.hands?.[1] ?? null;
  const left = meta?.hands?.[0] ?? null;
  const hand = right ? { x: right[0], y: right[1] } : left ? { x: left[0], y: left[1] } : { x: X + 48, y: C + 170 };
  switch (item.anchor) {
    case 'crown':
      return { x: X - w / 2 + dx, y: C - 70 - h + dy, w, h };
    case 'band':
      return { x: X - w / 2 + dx, y: C - 34 - h + dy, w, h };
    case 'ears':
      return { x: X - w / 2 + dx, y: C - 24 - h * 0.72 + dy, w, h };
    case 'bow':
      return { x: X + 30 - w / 2 + dx, y: C - 82 - h / 2 + dy, w, h };
    case 'eyes':
      return { x: X - w / 2 + dx, y: C - 31 - h / 2 + dy, w, h };
    case 'neck':
      return { x: X - w / 2 + dx, y: C + 3 + dy, w, h };
    case 'tie':
      return { x: X - w / 2 + dx, y: C + 9 - h / 2 + dy, w, h };
    case 'back':
      return { x: X - w / 2 + dx, y: C + 80 - h / 2 + dy, w, h };
    case 'cape':
      return { x: X - w / 2 + dx, y: C - 4 + dy, w, h };
    case 'pack':
      return { x: X - w / 2 + dx, y: C - 6 + dy, w, h };
    case 'grip':
      return { x: hand.x - w / 2 + dx, y: hand.y - h * 0.8 + dy, w, h };
    case 'strap':
      return { x: hand.x - w / 2 + 6 + dx, y: hand.y - 8 + dy, w, h };
    case 'guitar':
      return { x: hand.x - w / 2 - 16 + dx, y: hand.y - h * 0.62 + dy, w, h };
    default:
      return { x: X - w / 2, y: C, w, h };
  }
}

/** The podium crown: where a big gold crown sits on this look's head, as % of the 320x440 avatar. */
export function crownBox(outfit: string, w = 104): { left: number; top: number; width: number } {
  const crown = gsAcc('gold-crown');
  const meta = (GS_META.acc as Record<string, { w: number; h: number }>)['gold-crown'] ?? { w: 244, h: 170 };
  const box = accBox({ ...(crown as GsAccessory), w, dy: 8 }, outfit, meta);
  return { left: (box.x / 320) * 100, top: (box.y / 440) * 100, width: (w / 320) * 100 };
}

const BACK = new Set(['back']);

function keyOf(look: GsLook, mode: string): string {
  return `${mode}|${look.outfit}|${look.hair}|${look.skin}|${[...look.acc].sort().join(',')}`;
}

/** Paint a full contestant: wings, back hair, outfit, face and hair, then the accessories. */
export function avatarURL(look: GsLook): string {
  const key = keyOf(look, 'full');
  const hit = urls.get(key);
  if (hit) return hit;
  const body = skinned(bodyFile(look.outfit), bodyFile(`${look.outfit}.skin`), bodyMeta(look.outfit)?.ref ?? [252, 188, 122], look.skin);
  const head = skinned(headFile(look.hair), headFile(look.hair, '.skin'), headMeta(look.hair)?.ref ?? [252, 188, 122], look.skin);
  const back = peekSprite(headFile(look.hair, '.back'));
  if (!body || !head) return '';
  const c = document.createElement('canvas');
  c.width = GS_W;
  c.height = GS_H;
  const g = c.getContext('2d');
  if (!g) return '';
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const items = look.acc.map((id) => gsAcc(id)).filter((x): x is GsAccessory => Boolean(x) && x?.slot !== 'feet');
  const feet = shoeLayers(look, body);
  const drawAcc = (item: GsAccessory) => {
    const img = peekSprite(accFile(item.id));
    if (!img) return;
    const box = accBox(item, look.outfit, size(img));
    if (item.anchor === 'ears') {
      // Headphones: split at the middle so each cup sits on an ear; the band stretches between.
      const { w: sw, h: sh } = size(img);
      const half = sw / 2;
      const gap = 54;
      const hw = box.w / 2;
      g.drawImage(img, 0, 0, half, sh, box.x - gap / 2, box.y, hw, box.h);
      g.drawImage(img, half, 0, half, sh, box.x + hw + gap / 2, box.y, hw, box.h);
      g.drawImage(img, half - 1, 0, 2, sh, box.x + hw - gap / 2 - 0.5, box.y, gap + 1, box.h);
      return;
    }
    g.drawImage(img, box.x, box.y, box.w, box.h);
  };
  const outfit = gsOutfit(look.outfit);
  items.filter((item) => BACK.has(item.slot) && !(outfit.winged && item.anchor === 'back')).forEach(drawAcc);
  const bm = bodyMeta(look.outfit);
  const hm = headMeta(look.hair);
  const hx = (bm?.cx ?? 160) - (hm?.cx ?? 60);
  const hy = (bm?.chin ?? 96) - (hm?.chin ?? 120);
  if (back) g.drawImage(back, Math.round(hx), Math.round(hy));
  feet.behind(g);
  g.drawImage(feet.body, 0, 0);
  feet.front(g);
  g.drawImage(head, Math.round(hx), Math.round(hy));
  const order: Record<string, number> = { face: 1, head: 2, neck: 3, hand: 4 };
  items
    .filter((item) => !BACK.has(item.slot))
    .sort((a, b) => order[a.slot] - order[b.slot])
    .forEach(drawAcc);
  const url = c.toDataURL('image/png');
  urls.set(key, url);
  if (urls.size > 160) {
    const first = urls.keys().next().value;
    if (first) urls.delete(first);
  }
  return url;
}

/** A pair of shoes for the wardrobe tile, in the contestant's skin tone (open shoes show a foot). */
export function shoeTileURL(id: string, skin: string): string {
  const key = `shoe|${id}|${skin}`;
  const hit = urls.get(key);
  if (hit) return hit;
  const sm = shoeMeta(id);
  const shoe = shoeImg(id, skin);
  if (!sm || !shoe) return '';
  const c = document.createElement('canvas');
  c.width = 200;
  c.height = 120;
  const g = c.getContext('2d');
  if (!g) return '';
  g.imageSmoothingQuality = 'high';
  const ph = sm.h - sm.top;
  const s = Math.min(150 / (sm.w * 2 + 4), 110 / ph);
  const w = sm.w * s;
  const h = sm.h * s;
  const y = 116 - h;
  const gap = 6;
  g.drawImage(shoe, 100 - gap / 2 - w, y, w, h);
  g.save();
  g.translate(100 + gap / 2 + w, y);
  g.scale(-1, 1);
  g.drawImage(shoe, 0, 0, w, h);
  g.restore();
  const url = c.toDataURL('image/png');
  urls.set(key, url);
  return url;
}

/** Just the hairstyle on the contestant's face, for wardrobe tiles. */
export function hairTileURL(hair: string, skin: string): string {
  const key = `hair|${hair}|${skin}`;
  const hit = urls.get(key);
  if (hit) return hit;
  const head = skinned(headFile(hair), headFile(hair, '.skin'), headMeta(hair)?.ref ?? [252, 188, 122], skin);
  const back = peekSprite(headFile(hair, '.back'));
  if (!head) return '';
  const hs = size(head);
  const bs = back ? size(back) : { w: 0, h: 0 };
  const w = Math.max(hs.w, bs.w);
  const h = Math.max(hs.h, bs.h);
  const c = document.createElement('canvas');
  c.width = 200;
  c.height = 200;
  const g = c.getContext('2d');
  if (!g) return '';
  const s = Math.min(186 / w, 186 / h);
  const ox = (200 - w * s) / 2;
  const oy = (200 - h * s) / 2;
  g.imageSmoothingQuality = 'high';
  if (back) g.drawImage(back, ox, oy, bs.w * s, bs.h * s);
  g.drawImage(head, ox, oy, hs.w * s, hs.h * s);
  const url = c.toDataURL('image/png');
  urls.set(key, url);
  return url;
}
