// 同梱モデルだけを扱い、設定ファイルにはマシン固有のパスを持たせない。
export function validateRealesrgan(value) {
  if (!value || value.model !== 'realesr-animevideov3') {
    throw new Error('effects.enhance.realesrgan.model は realesr-animevideov3 を指定してください。');
  }
  if (![2, 3, 4].includes(value.scale)) {
    throw new Error('effects.enhance.realesrgan.scale は 2 / 3 / 4 を指定してください。');
  }
  if (!Number.isInteger(value.tile) || (value.tile !== 0 && value.tile < 32)) {
    throw new Error('effects.enhance.realesrgan.tile は 0 または 32 以上の整数で指定してください。');
  }
}
