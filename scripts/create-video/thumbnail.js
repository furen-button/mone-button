// Node とブラウザで共有するサムネイル形式。任意の URL やファイルパスは受けない。
export const THUMBNAIL_SIZE = { width: 1280, height: 720 };
export const FONT_WEIGHTS = {
  'Dela Gothic One': [400],
  'Mochiy Pop One': [400],
  'M PLUS Rounded 1c': [100, 300, 400, 500, 700, 800, 900],
  'RocknRoll One': [400],
  'Reggae One': [400],
  'Rampart One': [400],
  'Potta One': [400],
  'Zen Maru Gothic': [300, 400, 500, 700, 900],
  'Noto Sans JP': Array.from({ length: 9 }, (_, i) => (i + 1) * 100),
  'Kaisei Decol': [400, 500, 700],
  // 汎用のゴシック体（2026-11-16 追加。根拠は docs/tasks/11-02-thumbnail.md）。
  'M PLUS 1p': [100, 300, 400, 500, 700, 800, 900],
  'M PLUS 2': Array.from({ length: 9 }, (_, i) => (i + 1) * 100),
  'Zen Kaku Gothic New': [300, 400, 500, 700, 900],
  'Zen Kaku Gothic Antique': [300, 400, 500, 700, 900],
  'BIZ UDPGothic': [400, 700],
  'Murecho': Array.from({ length: 9 }, (_, i) => (i + 1) * 100),
  'IBM Plex Sans JP': [100, 200, 300, 400, 500, 600, 700],
  'Sawarabi Gothic': [400],
  // バラエティのテロップ向き（2026-11-16 追加）。Darumadrop One / Rock 3D はかなと英数字だけ（漢字 0 字）、
  // Chokokutai も漢字 1 字だけで、漢字はブラウザの代替フォントで描かれる。かなや数字の見出し向き。
  'Train One': [400],
  'Hachi Maru Pop': [400],
  'Yusei Magic': [400],
  'Kaisei Tokumin': [400, 500, 700, 800],
  'Yuji Boku': [400],
  'Darumadrop One': [400],
  'Rock 3D': [400],
  'Chokokutai': [400],
};

export function parseAssetRef(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const match = /^(frame|image|face):(.+)$/u.exec(value);
  if (!match) {
    return null;
  }
  const [, type, id] = match;
  const valid =
    type === 'face'
      ? /^[a-z0-9-]+\/[\w-]+\.png$/u.test(id)
      : type === 'frame'
        ? /^[0-9a-f]{40}$/u.test(id)
        : /^[0-9a-f]{32}$/u.test(id);
  return valid ? { type, id } : null;
}

function fail(message) {
  throw new Error(message);
}
function object(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    fail('オブジェクトが必要です。');
  }
  return v;
}
function number(v, fallback, min, max) {
  if (v === undefined) {
    return fallback;
  }
  if (!Number.isFinite(v) || v < min || v > max) {
    fail(`数値は ${min}〜${max} で指定してください。`);
  }
  return v;
}
function string(v, fallback = '', max = 2000) {
  if (v === undefined) {
    return fallback;
  }
  if (typeof v !== 'string' || v.length > max) {
    fail('文字列が不正です。');
  }
  return v;
}
function color(v, fallback) {
  const result = string(v, fallback, 9);
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/iu.test(result)) {
    fail('色は #RRGGBB または #RRGGBBAA です。');
  }
  return result;
}
function choice(v, fallback, values) {
  if (v === undefined) {
    return fallback;
  }
  if (!values.includes(v)) {
    fail('選択値が不正です。');
  }
  return v;
}
function boolean(v, fallback) {
  if (v === undefined) {
    return fallback;
  }
  if (typeof v !== 'boolean') {
    fail('真偽値が必要です。');
  }
  return v;
}
function outline(v) {
  object(v);
  const out = { width: number(v.width, 0, 0, 100), color: color(v.color, '#FFFFFF') };
  // 縁のぼかし（任意）。文字の縁だけで使う。0 は保存しない。
  const blur = number(v.blur, 0, 0, 50);
  if (blur) {
    out.blur = blur;
  }
  return out;
}
function linearFill(v, from, to, angle) {
  const f = object(v);
  if (f.type !== 'linear') {
    fail('線形グラデーションを指定してください。');
  }
  return {
    type: 'linear',
    from: color(f.from, from),
    to: color(f.to, to),
    angle: number(f.angle, angle, -360, 360),
  };
}
// 文字の見た目（フォント・色・縁取り・字組み・斜体・横幅）。文字の層・コメントの部品・文字スタイルで共有する。
// 大きさ・行送り・揃えは見た目に含めない（スタイルを当てても大きさは変えない）。
function textLook(l, out = {}) {
  out.font = choice(l.font, 'Dela Gothic One', Object.keys(FONT_WEIGHTS));
  out.weight = choice(l.weight, 400, FONT_WEIGHTS[out.font]);
  out.color = color(l.color, '#FF4FA0');
  if (l.gradient !== undefined) {
    out.gradient = {
      ...linearFill(l.gradient, '#FFFFFF', out.color, 0),
      scope: choice(l.gradient.scope, 'line', ['line', 'block']),
    };
  }
  out.emphasisColor = color(l.emphasisColor, '#FFD800');
  if (l.outlines !== undefined && (!Array.isArray(l.outlines) || l.outlines.length > 8)) {
    fail('縁取りは最大8層です。');
  }
  out.outlines = (l.outlines || []).map(outline);
  out.letterSpacing = number(l.letterSpacing, 0, -50, 100);
  // 斜体（度。正で右に倒れる）と横幅（1 で等倍）。既定の値は保存しない（前の形式と同じ JSON になる）。
  const skewX = number(l.skewX, 0, -45, 45);
  if (skewX) {
    out.skewX = skewX;
  }
  const scaleX = number(l.scaleX, 1, 0.3, 3);
  if (scaleX !== 1) {
    out.scaleX = scaleX;
  }
  return out;
}
export const SHAPES = ['spike', 'arrow', 'burst'];
export const STYLE_LIMIT = 60;
// 文字スタイルの一覧（scripts/create-video/thumbnail-styles.json）。名前は重ならない。
export function normalizeStyles(value) {
  const v = object(value);
  if (v.version !== 1 || !Array.isArray(v.styles) || v.styles.length > STYLE_LIMIT) {
    fail(`version:1 / 最大 ${STYLE_LIMIT} 個のスタイルで指定してください。`);
  }
  const names = new Set();
  return {
    version: 1,
    styles: v.styles.map((raw) => {
      const item = object(raw);
      const name = string(item.name, '', 30).trim();
      if (!name || names.has(name)) {
        fail('スタイルの名前が空か、重なっています。');
      }
      names.add(name);
      return { name, style: textLook(object(item.style)) };
    }),
  };
}
// 文字スタイルを文字の層・コメントの部品に当てる。大きさ・位置・本文は変えない。
export function applyStyle(layer, style) {
  const look = textLook(style);
  const next = { ...layer, ...look };
  for (const key of ['gradient', 'skewX', 'scaleX']) {
    if (look[key] === undefined) {
      delete next[key];
    }
  }
  return next;
}
export function normalizeRecipe(value) {
  const v = object(value);
  if (typeof v.source !== 'string' || !/^cache:[\w-]+$/u.test(v.source)) {
    fail('高画質キャッシュを指定してください。');
  }
  return {
    source: v.source,
    at: number(v.at, 0, 0, 86400),
    upscale: choice(v.upscale, 'anime4k', ['none', 'anime4k']),
  };
}

export function normalizeProject(value, { template = false } = {}) {
  const v = object(value);
  if (
    v.version !== 1 ||
    v.size?.width !== 1280 ||
    v.size?.height !== 720 ||
    !Array.isArray(v.layers) ||
    v.layers.length > 80
  ) {
    fail('version:1 / 1280×720 / 最大80レイヤーで指定してください。');
  }
  const ids = new Set();
  const layers = v.layers.map((raw) => {
    const l = object(raw);
    const id = string(l.id, '', 80);
    if (!/^[\w-]+$/u.test(id) || ids.has(id)) {
      fail('レイヤー ID が不正または重複しています。');
    }
    ids.add(id);
    const type = choice(l.type, null, ['image', 'text', 'rect', 'comment', 'shape']);
    if (!type) {
      fail('レイヤー種別が必要です。');
    }
    const out = {
      id,
      type,
      x: number(l.x, 640, -10000, 10000),
      y: number(l.y, 360, -10000, 10000),
      rotation: number(l.rotation, 0, -3600, 3600),
      opacity: number(l.opacity, 1, 0, 1),
      hidden: boolean(l.hidden, false),
      locked: boolean(l.locked, false),
    };
    // レイヤーの一覧に出す名前（任意）。空なら一覧は本文・役割・種類から名前を作る。
    const name = string(l.name, '', 60).trim();
    if (name) {
      out.name = name;
    }
    // 属するグループ（任意）。グループの名前は project.groups に持つ。
    if (l.group !== undefined) {
      out.group = groupId(l.group);
    }
    if (l.slot !== undefined) {
      out.slot = choice(
        l.slot,
        null,
        type === 'image' ? ['frame', 'face'] : type === 'text' ? ['title', 'subtitle'] : [],
      );
    }
    if (type === 'image') {
      if (l.src !== undefined) {
        const ref = parseAssetRef(l.src);
        if (!ref || (template && (ref.type !== 'face' || l.slot))) {
          fail('素材の参照が不正です。テンプレートの slot は src を持てません。');
        }
        out.src = l.src;
      }
      if (l.recipe !== undefined) {
        if (template || (l.src && parseAssetRef(l.src)?.type !== 'frame')) {
          fail('recipe はプロジェクトの frame 素材にだけ保存できます。');
        }
        out.recipe = normalizeRecipe(l.recipe);
      }
      out.scale = number(l.scale, 1, 0.01, 20);
      out.fit = choice(l.fit, 'free', ['free', 'cover']);
      out.flipX = boolean(l.flipX, false);
      if (l.outline !== undefined) {
        out.outline = outline(l.outline);
      }
      if (l.shadow !== undefined) {
        const s = object(l.shadow);
        out.shadow = {
          blur: number(s.blur, 0, 0, 100),
          x: number(s.x, 0, -100, 100),
          y: number(s.y, 0, -100, 100),
          color: color(s.color, '#00000080'),
        };
      }
      const f = l.filter === undefined ? {} : object(l.filter);
      out.filter = { blur: number(f.blur, 0, 0, 100), brightness: number(f.brightness, 1, 0, 3) };
    } else if (type === 'text') {
      out.text = string(l.text, 'タイトル');
      out.size = number(l.size, 100, 1, 600);
      textLook(l, out);
      out.lineHeight = number(l.lineHeight, 1.1, 0.5, 3);
      out.align = choice(l.align, 'left', ['left', 'center', 'right']);
    } else if (type === 'comment') {
      // コメント欄の吹き出し 1 つ（縁・箱・アイコン・文字）。(x, y) は箱の左上。
      out.w = number(l.w, 620, 40, 2000);
      out.h = number(l.h, 96, 20, 600);
      out.radius = number(l.radius, 26, 0, 300);
      out.boxColor = color(l.boxColor, '#FFFFFF');
      out.edgeColor = color(l.edgeColor, '#1A1A1A');
      out.edgeWidth = number(l.edgeWidth, 5, 0, 40);
      // アイコンの色。無ければアイコンを描かない（返しの吹き出し）。
      if (l.icon !== undefined) {
        out.icon = color(l.icon, '#1E8FE8');
      }
      out.text = string(l.text, 'コメント', 200);
      out.size = number(l.size, 60, 1, 300);
      textLook(l, out);
    } else if (type === 'shape') {
      // 決まった形の部品。(x, y) は外接矩形の左上。
      out.shape = choice(l.shape, 'spike', SHAPES);
      out.w = number(l.w, 300, 1, 4000);
      out.h = number(l.h, 200, 1, 4000);
      out.fill = color(l.fill, '#FFFFFF');
      out.stroke = color(l.stroke, '#000000');
      out.strokeWidth = number(l.strokeWidth, 6, 0, 60);
    } else {
      out.w = number(l.w, 300, 1, 10000);
      out.h = number(l.h, 150, 1, 10000);
      out.radius = number(l.radius, 0, 0, 1000);
      out.fill =
        typeof l.fill === 'string' || l.fill === undefined
          ? color(l.fill, '#6B3FA0')
          : linearFill(l.fill, '#6B3FA0', '#FF4FA0', 90);
    }
    return out;
  });
  return { version: 1, size: { ...THUMBNAIL_SIZE }, ...groupLayers(layers, v.groups) };
}

export const GROUP_LIMIT = 40;
function groupId(v) {
  const id = string(v, '', 80);
  if (!/^[\w-]+$/u.test(id)) {
    fail('グループ ID が不正です。');
  }
  return id;
}
// グループは層を入れ子にせず、層の group と project.groups（名前）で持つ。描画・整列・吸着は平らな層のまま使える。
// 同じグループの層は重なり順で隣り合わせる（いちばん手前の層の位置に集める）。
// 層が 1 つも無いグループは落とし、宣言の無いグループは名前無しで足す。groups が空なら書かない。
function groupLayers(layers, value) {
  const declared = new Map();
  if (value !== undefined) {
    if (!Array.isArray(value) || value.length > GROUP_LIMIT) {
      fail(`groups は最大 ${GROUP_LIMIT} 個の配列で指定してください。`);
    }
    for (const raw of value) {
      const g = object(raw);
      const id = groupId(g.id);
      if (declared.has(id)) {
        fail('グループ ID が重複しています。');
      }
      declared.set(id, string(g.name, '', 60).trim());
    }
  }
  const members = new Map();
  for (const l of layers) {
    if (l.group) {
      members.set(l.group, [...(members.get(l.group) || []), l]);
    }
  }
  if (members.size > GROUP_LIMIT) {
    fail(`グループは最大 ${GROUP_LIMIT} 個です。`);
  }
  const ordered = [];
  const placed = new Set();
  for (const l of [...layers].reverse()) {
    if (!l.group) {
      ordered.push(l);
    } else if (!placed.has(l.group)) {
      placed.add(l.group);
      ordered.push(...[...members.get(l.group)].reverse());
    }
  }
  ordered.reverse();
  const groups = [...placed].reverse().map((id) => (declared.get(id) ? { id, name: declared.get(id) } : { id }));
  return groups.length ? { layers: ordered, groups } : { layers: ordered };
}

export function applyTemplate(template, slots = {}) {
  const project = normalizeProject(template, { template: true });
  for (const layer of project.layers) {
    const value = slots[layer.slot];
    if (value === undefined) {
      continue;
    }
    if (layer.type === 'text') {
      layer.text = value;
    } else if (layer.type === 'image') {
      if (typeof value === 'string') {
        layer.src = value;
      } else {
        layer.src = value.src;
        layer.recipe = value.recipe;
      }
    }
  }
  return normalizeProject(project);
}
