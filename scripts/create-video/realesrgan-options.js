// 同梱モデルだけを扱い、設定ファイルにはマシン固有のパスを持たせない。
export const REALESRGAN_SCALES = [2, 3, 4];

// scale は 'auto'（既定）か 2 / 3 / 4。設定エディタの選択欄は文字列しか扱わないので '2' のような数字の文字列も受ける。
export function validateRealesrgan(value) {
  if (!value || value.model !== 'realesr-animevideov3') {
    throw new Error('effects.enhance.realesrgan.model は realesr-animevideov3 を指定してください。');
  }
  if (value.scale !== 'auto' && fixedScale(value.scale) === null) {
    throw new Error('effects.enhance.realesrgan.scale は auto / 2 / 3 / 4 を指定してください。');
  }
  if (!Number.isInteger(value.tile) || (value.tile !== 0 && value.tile < 32)) {
    throw new Error('effects.enhance.realesrgan.tile は 0 または 32 以上の整数で指定してください。');
  }
}

// 前景に必要な拡大率を満たす最小のモデル倍率を選ぶ。4 倍を超える分は合成時の lanczos で伸ばす。
// 大きい切り出し（1.1〜2 倍で足りる）まで x4 にすると、出力画素が x2 の 4 倍になって ESR が 1 fps 前後まで落ちる。
export function resolveRealesrganScale(scale, reframe) {
  const fixed = fixedScale(scale);
  if (fixed !== null) {
    return fixed;
  }
  const ratio = foregroundRatio(reframe);
  if (ratio === null) {
    return 4;
  }
  return REALESRGAN_SCALES.find((candidate) => candidate >= ratio - 1e-6) ?? 4;
}

// 前景の出力サイズ ÷ 切り出しサイズの大きい方。
export function foregroundRatio(reframe) {
  const fg = reframe?.foreground;
  const crop = reframe?.crop;
  if (!fg || !crop || !(crop.w > 0) || !(crop.h > 0)) {
    return null;
  }
  return Math.max(fg.w / crop.w, fg.h / crop.h);
}

function fixedScale(scale) {
  const n = typeof scale === 'string' && /^\d$/u.test(scale) ? Number(scale) : scale;
  return REALESRGAN_SCALES.includes(n) ? n : null;
}
