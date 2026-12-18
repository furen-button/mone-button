export const PUNCH_FX_DEFAULTS = {
  enabled: false,
  focus: {
    enabled: true, minSec: 1.0, maxSec: 2.2, tail: 0.4,
    gapX: 56, gapY: 28, lineCount: 96, lineWidth: 16, variation: 70, frequency: 10,
    color: '#ffffff', fade: 0.06, centerY: 0.46,
    shadow: 'rgba(0,0,0,0.45)', shadowBlur: 8,
  },
  se: { file: 'assets/create-video/拍子木1.mp3', volume: 0.7, lead: 0.05 },
  overrides: {},
};

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = (value, min = 0, max = Infinity) =>
  Number.isFinite(value) && value >= min && value <= max;

export function validatePunchFx(effects, errors) {
  const spec = effects?.punchFx;
  const prefix = 'effects.punchFx';
  if (!object(spec) || typeof spec.enabled !== 'boolean') {
    errors.push(`${prefix}.enabled は boolean で指定してください。`);
  }
  const focus = spec?.focus;
  if (!object(focus) || typeof focus.enabled !== 'boolean') {
    errors.push(`${prefix}.focus.enabled は boolean で指定してください。`);
  }
  for (const key of ['minSec', 'maxSec', 'tail', 'fade', 'shadowBlur']) {
    if (!number(focus?.[key])) {
      errors.push(`${prefix}.focus.${key} は 0 以上の有限数で指定してください。`);
    }
  }
  for (const key of ['gapX', 'gapY', 'variation', 'centerY']) {
    const max = key === 'centerY' ? 1 : 100;
    if (!number(focus?.[key], 0, max)) {
      errors.push(`${prefix}.focus.${key} は 0〜${max} で指定してください。`);
    }
  }
  for (const key of ['lineCount', 'lineWidth', 'frequency']) {
    if (!number(focus?.[key]) || focus[key] <= 0
        || (key === 'lineCount' && !Number.isInteger(focus[key]))) {
      errors.push(`${prefix}.focus.${key} は正の${key === 'lineCount' ? '整数' : '有限数'}で指定してください。`);
    }
  }
  if (focus?.maxSec < focus?.minSec) {
    errors.push(`${prefix}.focus.maxSec は minSec 以上で指定してください。`);
  }
  if (typeof focus?.color !== 'string' || !/^#[0-9a-f]{6}$/iu.test(focus.color)) {
    errors.push(`${prefix}.focus.color は #RRGGBB で指定してください。`);
  }
  if (focus?.shadow !== null && (typeof focus?.shadow !== 'string' || !focus.shadow.trim())) {
    errors.push(`${prefix}.focus.shadow は CSS 色の文字列または null で指定してください。`);
  }
  validateSe(spec?.se, `${prefix}.se`, errors, true);
  if (!object(spec?.overrides)) {
    errors.push(`${prefix}.overrides はクリップ名をキーにしたオブジェクトで指定してください。`);
  } else {
    for (const [base, override] of Object.entries(spec.overrides)) {
      const name = `${prefix}.overrides.${base}`;
      if (!object(override)) {
        errors.push(`${name} はオブジェクトで指定してください。`);
        continue;
      }
      for (const [key, value] of Object.entries(override)) {
        const valid = ['punch', 'punchEnd'].includes(key) ? number(value)
          : key === 'focusY' ? number(value, 0, 1)
          : key === 'off' ? typeof value === 'boolean'
          : key === 'se' && value === false;
        if (!valid) {
          errors.push(`${name}.${key} が不正です。`);
        }
      }
      if (override.punchEnd < override.punch) {
        errors.push(`${name}.punchEnd は punch 以上で指定してください。`);
      }
    }
  }
  validateSe(effects?.startSe, 'effects.startSe', errors, false);
}

function validateSe(se, name, errors, punch) {
  if (se === null) {
    return;
  }
  if (!object(se)) {
    errors.push(`${name} は効果音の設定または null で指定してください。`);
    return;
  }
  if (typeof se.file !== 'string' || !se.file.trim()) {
    errors.push(`${name}.file は空でない文字列で指定してください。`);
  }
  for (const key of punch ? ['volume', 'lead'] : ['volume', 'at', 'fadeOut']) {
    if ((!punch && se[key] === undefined) || (key === 'fadeOut' && se[key] === null)) {
      continue;
    }
    if (!number(se[key]) || (key === 'fadeOut' && se[key] === 0)) {
      errors.push(`${name}.${key} は${key === 'fadeOut' ? '正の' : '0 以上の'}有限数で指定してください。`);
    }
  }
}
