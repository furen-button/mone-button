import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MOTION_EFFECTS } from './motion.js';
import { PUNCH_FX_DEFAULTS, validatePunchFx } from './punch-fx-options.js';
import { validateRealesrgan } from './realesrgan-options.js';
import { songConfigErrors } from './song-telop.js';

const __filename = fileURLToPath(import.meta.url);
const moduleDir = path.dirname(__filename);
export const projectRoot = path.resolve(moduleDir, '../..');

// YouTube のチャプターの最短秒数。summary.chapters.minSec はこれより短くできない。
const YOUTUBE_MIN_CHAPTER_SEC = 10;

export const ALIGN = {
  'top-left': 7,
  'top-center': 8,
  'top-right': 9,
  'middle-left': 4,
  center: 5,
  'middle-right': 6,
  'bottom-left': 1,
  'bottom-center': 2,
  'bottom-right': 3,
};

export const DEFAULTS = {
  select: {
    mode: 'videoId',
    videoId: null,
    categories: [],
    files: [],
    exclude: [],
    order: 'date',
    limit: null,
    dataDir: null,
  },
  output: {
    dir: 'output',
    name: null,
    resolution: '1280x720',
    fps: 30,
    split: null,
  },
  source: 'existing',
  normalizeCache: true,
  font: 'Hiragino Sans',
  fontsDir: '/System/Library/Fonts',
  telops: {
    title: {
      enabled: true,
      align: 'top-center',
      size: 0.03,
      font: null,
      autoShrink: true,
      minSize: 0.02,
      maxHeight: 0.09,
      marginH: 0.035,
      text: null,
      overrides: {},
      // {date}（YYYY/MM/DD）と {title} の書式。null なら従来どおりタイトルだけを出す。
      format: null,
      // true で 1 行に収まるまで minSize へ縮め、それでも入らなければタイトル末尾を「…」で省く。
      singleLine: false,
      layout: 'default',
      color: 'FFFFFF',
      box: { enabled: true, fill: '2E9B0E', pad: 12 },
      fade: [200, 200],
    },
    date: {
      enabled: true,
      align: 'top-right',
      size: 0.03,
      font: null,
      color: 'FFFFFF',
    },
    time: {
      enabled: true,
      align: 'bottom-right',
      size: 0.042,
      font: null,
      color: 'FFFFFF',
    },
    serif: {
      timing: { enabled: false, minShowSec: 0.7 },
      enabled: true,
      align: 'bottom-center',
      size: 0.08,
      font: null,
      autoShrink: true,
      minSize: 0.05,
      maxHeight: 0.3,
      color: '2020D0',
      bold: true,
      box: {
        enabled: true,
        fill: 'FFFFFF',
        border: '0000CC',
        borderWidth: 6,
        pad: 10,
        radius: 16,
        opacity: 1,
      },
      shadow: 2,
      fade: [150, 150],
      karaoke: false,
      layout: 'wrap',
      // クリップ（base）ごとの align 上書き。セリフが画面の要素と被るクリップだけ位置を変える。
      // プリセット単位で持つので、同じクリップでも見た目の違う別のプリセット（Shorts など）には効かない。
      alignOverrides: {},
      faceRange: { enabled: false, top: 0.02, minHeight: 0.12, maxHeight: 0.30, fallbackBottom: 0.24 },
      // serif の {語} を描く色。{語|RRGGBB} と書けばその色が優先される。
      emphasis: { color: 'FFD800' },
      // 顔検出でセリフボックスが演者の顔と重なるクリップだけ、顔の無い側へ寄せて幅を狭める。
      // gap は顔との間隔、minWidth は狭めたボックスの幅の下限（いずれも画面幅に対する割合）。
      // 下限を満たせないときは従来どおり全幅にし、QC が warn で知らせる。
      avoidFace: {
        enabled: true,
        gap: 0.0125,
        minWidth: 0.45,
        frames: 3,
      },
      // 叫びのセリフ（クリップ JSON の serifBig）を揺らす。style は shake.js の SHAKE_STYLES、ghostColor は残像の縁の色。
      shake: { enabled: false, style: 'echo', ghostColor: 'FF7AC8' },
      // 表示の頭で小さく出て弾む。叫びの揺れがある表示区間では揺れを優先する。
      popIn: { enabled: false, from: 0.4, peak: 1.18, ms: 260 },
      // 登場・退場の演出（motion.js）。rules を上から見て match に当たった最初のものを、無ければ default を使う。
      motion: { enabled: false, default: { in: 'spread', out: null }, rules: null },
      // space-lines の行送り（文字の大きさに対する倍率）。null は既定の 1.25。
      lineHeight: null,
    },
    // 長い歌のテロップ（song-telop.js）。minSec 秒以上のクリップか clips に書いたクリップで、曲名を左上のタグへ縮める。
    // clips の { mode: tag / lyrics / count / off } で、歌に合わせて塗る歌詞か、歌うたびに増える数を足す。
    song: {
      enabled: false,
      minSec: 15,
      introSec: 2.5,
      tag: { x: 0.019, y: 0.074, size: 0.05, maxWidth: 0.55, fill: '7E57C2', bar: 'FFE8A9', barBack: '6B3FA0' },
      lyrics: { size: 0.16, unsung: 'C8B8E0' },
      clips: {},
    },
    survival: {
      enabled: false,
      format: '生存 {time}',
      clearFormat: 'クリア {time}',
      size: 0.032,
      font: null,
      color: 'FFFFFF',
      outlines: [{ width: 2, color: '000000' }],
      graph: { x: 0.02, y: 0.18, w: 0.28, h: 0.09 },
      colors: { past: 'FFFFFF', current: 'FF4FA0', clear: 'FFD800', panel: '000000' },
      pastOpacity: 0.55,
      panelOpacity: 0.35,
    },
    progress: {
      enabled: true,
      align: 'top-left',
      size: 0.028,
      font: null,
      color: 'FFFFFF',
      format: '{i} / {n}',
      bar: true,
      // やられスタンプ。クリップ JSON の deathAt（先頭からの秒）で scale 倍に弾ませて戻す。color は弾む間の文字色。
      pop: { enabled: false, scale: 1.6, upMs: 90, downMs: 260, color: null },
    },
    // クリップ JSON の announce の文言を、クリップの頭に画面中央へ大きく出す（最後の回の予告など）。
    announce: {
      enabled: false,
      align: 'center',
      size: 0.16,
      font: null,
      color: 'FFD800',
      outlines: [{ width: 8, color: '000000' }],
      sec: 1.8,
      popIn: 1.8,
      popMs: 220,
      fade: [0, 300],
    },
  },
  cards: {
    enabled: true,
    position: 'before',
    duration: 1.5,
    // カード内テキスト（番号/タイトル/次のセリフ/情報）の既定フォント。null でグローバル font を使用。
    // 各ブロックの font を個別指定すればそちらが優先される。
    font: null,
    // カードの nextSerif 用スタイル上書き。telops.serif を継承し、ここに書いた差分だけ効く。
    // marginH/marginV は幅・高さに対する割合で位置も別指定できる（既定 0.08）。
    serif: {},
    background: {
      type: 'video',
      video: 'assets/create-video/5bg191クロスするハート背景.mp4',
      image: null,
      color: '0E7A34',
      gradient: { c0: '0E7A34', c1: '064D20' },
    },
    thumbnail: { enabled: true, y: 180, width: 760 },
    show: {
      index: true,
      nextSerif: true,
      title: true,
      date: true,
      uploader: true,
      sourceUrl: false,
    },
    index: {
      align: 'top-right',
      size: 0.12,
      font: null,
      color: 'FFFFFF',
      prefix: '',
      suffix: '',
    },
    se: {
      enabled: true,
      file: 'assets/create-video/パッ.mp3',
      fadeOut: 0.3,
    },
  },
  bgm: {
    enabled: false,
    file: 'assets/create-video/kamatamago_C00003_heaven-and-hell.mp3',
    volume: 0.15,
    fade: [1.0, 2.0],
  },
  endcaps: {
    survival: {
      enabled: false,
      duration: 6,
      title: 'クリアまでの生存時間',
      subtitle: 'やられ {deaths} 回 → {total} 回目でクリア（{clearTime}）',
      // 2 行目の集計（{elapsed} かかった時間 / {playTime} 生存時間の合計 / {average} 平均 など）。null で出さない。
      stats: null,
      background: { type: 'lastClip', blur: 40, brightness: -0.08 },
      movingAverage: 10,
      font: null,
      size: 0.055,
      // 見出しと副題・集計の文字の大きさ（出力の高さ比）。null なら size と size の 0.52 倍。
      titleSize: null,
      subtitleSize: null,
      // 目盛りの文字のフォント。null なら font。
      axisFont: null,
      // default = 従来のグラフ / deluxe = 金の立体の見出し・リボン・王冠・時間のプレート・光るグラフ（survival-deluxe.js）。
      layout: 'default',
      // deluxe の縦軸の見出し（縦書き）。null なら「生存時間」、空文字で出さない。
      yAxisLabel: null,
      // deluxe の見出しのまわりの星の数。
      sparkles: 6,
      // グラフをパーツ作成サイト（parts/survival-chart）の描画で重ねる。null 項目は render.js の既定。
      chart: { enabled: false, theme: 'cyber', animSec: 2.5, delaySec: 0.3, confetti: true, xAxisLabel: '挑戦回数', panel: null },
      // SE（[{ file, at, volume }]、at はカードの頭からの秒）。空なら無音。最後の audioFadeOut 秒で絞る。
      se: [],
      audioFadeOut: 0.8,
      outlines: [{ width: 2, color: '000000' }],
    },
    opening: {
      enabled: true,
      duration: 3.0,
      title: null,
      subtitle: '全{n}クリップ',
      font: null,
      // 完成済み動画を指定するとその動画をそのまま OP に使う（テロップ/SE/duration は無視、音声は動画のもの）。
      video: null,
      // default = カード背景に題名 / theater = 幕が開いて最初のクリップが現れる「開演」（theater.js）。
      layout: 'default',
      theater: {
        openAt: 2.6,
        openSec: 1.4,
        folds: 7,
        scallops: 9,
        titleSize: 0.075,
        // 題名の行ごとの大きさ（出力の高さ比）と色。null なら全行 titleSize / colors.title。足りない行は最後の値。
        lineSizes: null,
        lineColors: null,
        // 行ごとの見た目（theater-title.js）。plain / gold（主役）/ silver（副題）/ plate（名前のプレート）。null なら全行 plain。
        lineStyles: null,
        // 主役の行のまわりにまたたかせる星の数。0 で無し。
        sparkles: 0,
        // プレートの幅・星の位置の見積もりに使う全角 1 字の幅（文字サイズ比）。Dela Gothic One で 0.74。
        glyphRatio: 0.74,
        valanceFadeOut: 0.4,
        audioFadeOut: 0.6,
        colors: {
          base: '8E0E1E', shade: '4A0510', light: 'C8283A', valance: '5E0814', trim: 'D9A93A',
          spot: 'FFF1C2', title: 'FFE7A0', titleOutline: '5E0814',
        },
        // 開演の SE。at は OP の頭からの秒。
        se: [],
      },
    },
    ending: {
      enabled: true,
      duration: 4.0,
      text: 'ご視聴ありがとうございました',
      listClips: false,
      font: null,
      // 完成済み動画を指定するとその動画をそのまま ED に使う（テロップ/SE/duration は無視、音声は動画のもの）。
      video: null,
      // default は「ご視聴ありがとうございました」のカード、endscreen は YouTube の終了画面の要素を置く枠。
      layout: 'default',
      endscreen: {
        background: { type: 'lastClip', blur: 40, brightness: -0.08 },
        frame: { x: 0.03, y: 0.08, width: 0.94, height: 0.84, thickness: 0.007, color: 'FFFFFF', labelInset: 0.03, labelGap: 0.01 },
        labels: { top: 'おすすめアーカイブはこちら', bottom: '登録がまだの方はこちら' },
        label: { size: 0.06, color: 'FFFFFF', font: null, bold: false, shadow: 0, outlines: [{ width: 6, color: '333333' }] },
      },
    },
  },
  // 配信（videoId）が変わる繋ぎ目などに入れるトランジション。既定は none（従来どおり素のカット）。
  // 区切りカードがあるとクリップ同士が隣り合わないので、cards.enabled=false のときだけ効く。
  transitions: {
    mode: 'none',
    type: 'whip',
    // 出る側・入る側を合わせた長さ（秒）。半分ずつ各クリップの末尾と先頭に入る。
    duration: 0.5,
    // 片側で流れる距離（画面幅比）と、切り替わりの瞬間の横ブラーの強さ（gblur の sigma、画面幅比）。
    shift: 1.0,
    blur: 0.03,
    // 継ぎ目のクリップ音声のフェード（秒）。0 = 素のカット。audioFade は出る側のフェードアウト、
    // audioFadeIn は入る側のフェードイン（null なら audioFade と同じ）。
    audioFade: 0,
    audioFadeIn: null,
    se: {
      enabled: true,
      file: 'assets/create-video/シーン切り替え1.mp3',
      volume: 1.0,
    },
  },
  // npm run upload が読む値。title はひな形で、createVideo が解決して meta.json に書く。
  upload: {
    title: null,
    categoryId: '24',
    containsSyntheticMedia: false,
  },
  // YouTube 公開用メタデータの生成。概要欄テンプレートの可変部をここに置く。
  summary: {
    enabled: true,
    intro: null,
    notice: null,
    siteUrl: 'https://furen-button.github.io/mone-button/',
    officialChannelUrl: 'https://www.youtube.com/@KozueMone',
    footer: ['#梢桃音 #にじさんじ #にじさんじ切り抜き'],
    titleCandidates: [],
    tags: [],
    maxChars: 5000,
    maxBytes: 5000,
    sourcesOverflow: 'comment',
    commentClips: 'all',
    sourcesCommentNote: '元配信へのリンク（場面ごとの時刻付き）は固定コメントにまとめています。',
    chapters: {
      enabled: true,
      // clip = セリフごと / stream = 配信が変わる位置 / quarter = 配信日の 3 か月ごと / progress = 進行番号ごと。
      by: 'clip',
      progressStep: 50,
      progressLabel: '{from}〜{to}',
      fallback: 'quarter',
      minSec: 10,
      labels: {},
    },
  },
  qc: {
    enabled: false,
    allowEmptySerif: false,
    manifest: true,
    python: 'python3',
    signature: {
      pixFmt: 'yuv420p',
      sampleRate: 44100,
      channels: 2,
    },
    thresholds: {
      durationFrames: 1,
      // クリップ実尺とトリムで指定した期待尺の差の許容ミリ秒。
      clipDurationMs: 250,
      driftMs: 50,
      // 音声ストリーム尺 − 映像ストリーム尺。連結の累積音ズレがここに合計として出る。
      avGapMs: 50,
      // 音声パケットの pts の穴の合計。ソース由来の穴が残ると穴以降の音声が遅れる。
      audioHoleMs: 10,
      phashDistance: 12,
      // 取り込み側が ffmpeg-normalize（EBU R128 / -23 LUFS）で揃えるため、目標は -23 LUFS ±2 とする。
      integratedLufsMin: -25,
      integratedLufsMax: -21,
      truePeakMax: -1,
      segmentLufsRange: 3,
      // 文字矩形の幅は charWidth ベースの推定で実測より広めに出るため、端が触れただけでは衝突とみなさない。
      collisionAreaRatio: 0.2,
      silenceMinDuration: 0.8,
      blackMinDuration: 0.5,
      freezeMinDuration: 0.5,
      telopFillRatio: 0.3,
      telopColorDistance: 60,
      // これ未満の opacity のボックスは色一致率で判定できないので焼き込み判定をスキップする。
      telopMinOpacity: 0.9,
      chapterDriftSec: 1,
      minSyncCorrelation: 0.15,
    },
    static: {
      maxSerifLines: 4,
    },
    // コンタクトシート（代表フレームの一覧 PNG）。--contact / --review で使う。
    contact: {
      cellWidth: 480,
      columns: 4,
      fontFile: null,
    },
    // コンタクトシートを claude CLI に読ませる目視レビュー。非決定的なので合否には反映しない。
    review: {
      claudeBin: 'claude',
      timeoutMs: 300000,
    },
  },
  // クリップごとの編集（追加のテロップ・演出の選択・映像の加工・効果音）の JSON（edits.js）。リポジトリからの相対パス。
  edits: null,
  effects: {
    punchFx: PUNCH_FX_DEFAULTS,
    startSe: null,
    camera: { enabled: true },
    reframe: {
      enabled: false,
      zoom: 1,
      frames: 3,
      pick: 'largest',
      target: { x: 0.5, y: 0.45 },
      maxZoom: 3,
      minFaceHeight: 0,
      fill: 'blur',
      x: null,
      y: null,
      python: 'python3',
      cascade: null,
    },
    zoom: {
      enabled: false,
      mode: 'punch',
      scale: 1.3,
      lead: 0.15,
      minDuration: 2.0,
      minStart: 0.3,
      minZoomDuration: 0.8,
      focus: {
        mode: 'face',
        x: 0.5,
        y: 0.5,
        python: 'python3',
        cascade: null,
        frames: 3,
      },
      analysis: {
        window: 0.1,
        smooth: 3,
        minProminence: 3.0,
        silenceFloor: -60.0,
      },
    },
    // アニメ向け線補正（Anime4K GLSL を ffmpeg libplacebo で適用）。1080p cache の YouTube 圧縮ボケを整え、
    // zoom の 1.3 倍拡大を CNN アップスケールにする。既定 OFF。CLI の --enhance / --no-enhance。
    enhance: {
      enabled: false,
      backend: 'anime4k',
      realesrgan: { model: 'realesr-animevideov3', scale: 'auto', tile: 0 },
      shadersDir: null,
      restore: 'Restore_CNN_M',
      upscale: 'Upscale_CNN_x2_M',
      clampHighlights: true,
      minSourceHeight: 720,
      required: false,
      // 補正（scale〜Anime4K の復元）までを済ませた映像を cache/createVideo/enhanced/ に残し、描き直しで使い回す（enhance-cache.js）。
      cache: true,
    },
  },
};

export function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    let token = argv[i];
    if (!token.startsWith('--')) continue;
    token = token.slice(2);

    if (token.startsWith('no-')) {
      appendOpt(opts, token.slice(3), false);
      continue;
    }

    const eq = token.indexOf('=');
    if (eq >= 0) {
      appendOpt(opts, token.slice(0, eq), token.slice(eq + 1));
      continue;
    }

    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      appendOpt(opts, token, next);
      i++;
    } else {
      appendOpt(opts, token, true);
    }
  }
  return opts;
}

function appendOpt(opts, key, value) {
  if (opts[key] === undefined) {
    opts[key] = value;
  } else if (Array.isArray(opts[key])) {
    opts[key].push(value);
  } else {
    opts[key] = [opts[key], value];
  }
}

export function npmConfig(key) {
  const lower = key.toLowerCase().replaceAll('-', '_');
  for (const [envKey, value] of Object.entries(process.env)) {
    if (envKey.toLowerCase() === `npm_config_${lower}`) return value;
  }
  return undefined;
}

function optValue(opts, key) {
  if (opts[key] !== undefined) return opts[key];
  return npmConfig(key);
}

function optBool(opts, key) {
  const v = optValue(opts, key);
  if (v === undefined) return undefined;
  if (v === false || v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
  return true;
}

function optString(opts, key) {
  const v = optValue(opts, key);
  if (v === undefined || v === true || v === false) return undefined;
  return String(Array.isArray(v) ? v.at(-1) : v);
}

function splitList(value) {
  const values = Array.isArray(value) ? value : [value];
  return values
    .flatMap((item) => String(item).split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

export function deepMerge(base, override) {
  if (Array.isArray(base) || Array.isArray(override)) {
    return override === undefined ? structuredClone(base) : structuredClone(override);
  }
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? structuredClone(base) : structuredClone(override);
  }
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    out[key] = key in out ? deepMerge(out[key], value) : structuredClone(value);
  }
  return out;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

export function resolveProjectPath(value) {
  if (!value) return null;
  return path.isAbsolute(value) ? value : path.join(projectRoot, value);
}

export function rgbToAssBgr(value, alpha = '00') {
  const raw = String(value || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
    throw new Error(`色は RGB 6 桁 hex で指定してください: ${value}`);
  }
  const rr = raw.slice(0, 2).toUpperCase();
  const gg = raw.slice(2, 4).toUpperCase();
  const bb = raw.slice(4, 6).toUpperCase();
  const aa = String(alpha).replace(/^#/, '').padStart(2, '0').slice(0, 2).toUpperCase();
  return `&H${aa}${bb}${gg}${rr}`;
}

export function assOverrideColor(value, alpha = '00') {
  return `${rgbToAssBgr(value, alpha)}&`;
}

export function loadConfig(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const explicitConfig = optString(opts, 'config');
  const defaultConfigPath = path.join(moduleDir, 'config.json');
  const configPath = explicitConfig ? path.resolve(projectRoot, explicitConfig) : defaultConfigPath;

  let config = structuredClone(DEFAULTS);
  if (fs.existsSync(configPath)) {
    const fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config = deepMerge(config, fileConfig);
  } else if (explicitConfig) {
    throw new Error(`設定ファイルが見つかりません: ${configPath}`);
  }

  config = deepMerge(config, cliConfig(opts));
  config.__meta = {
    configPath: fs.existsSync(configPath) ? configPath : null,
    cli: opts,
  };
  validateConfig(config);
  // プリセットにリポジトリからの相対パス（assets/create-video/fonts など）を書けるようにする。
  config.fontsDir = resolveProjectPath(config.fontsDir);
  return config;
}

function cliConfig(opts) {
  const out = {};

  const videoId = optString(opts, 'videoId');
  if (videoId) {
    out.select = { ...(out.select || {}), videoId };
    if (!optString(opts, 'mode')) out.select.mode = 'videoId';
  }

  const categoryOpt = optValue(opts, 'category');
  if (categoryOpt !== undefined) {
    out.select = { ...(out.select || {}), categories: splitList(categoryOpt) };
    if (!optString(opts, 'mode')) out.select.mode = 'category';
  }

  const filesOpt = optValue(opts, 'files');
  if (filesOpt !== undefined) {
    out.select = { ...(out.select || {}), files: splitList(filesOpt) };
    if (!optString(opts, 'mode')) out.select.mode = 'files';
  }

  const excludeOpt = optValue(opts, 'exclude');
  if (excludeOpt !== undefined) {
    out.select = { ...(out.select || {}), exclude: splitList(excludeOpt) };
  }

  for (const key of ['mode', 'order']) {
    const v = optString(opts, key);
    if (v) out.select = { ...(out.select || {}), [key]: v };
  }

  const limit = optString(opts, 'limit');
  if (limit) out.select = { ...(out.select || {}), limit: Number(limit) };

  const source = optString(opts, 'source');
  if (source) out.source = source;

  const normalize = optBool(opts, 'normalize');
  if (normalize !== undefined) out.normalizeCache = normalize;

  const resolution = optString(opts, 'resolution');
  if (resolution) out.output = { ...(out.output || {}), resolution };

  const outPath = optString(opts, 'out');
  if (outPath) out.output = { ...(out.output || {}), name: outPath };

  const font = optString(opts, 'font');
  if (font) out.font = font;

  const title = optString(opts, 'title');
  if (title) out.titleOverride = title.replace(/\\n/g, '\n');

  const cards = optBool(opts, 'cards');
  if (cards === false) {
    out.cards = { enabled: false };
    out.endcaps = { opening: { enabled: false }, ending: { enabled: false } };
  } else if (cards === true) {
    out.cards = { enabled: true };
  }

  const bgm = optBool(opts, 'bgm');
  if (bgm !== undefined) out.bgm = { enabled: bgm };

  // --zoom / --enhance はどちらも out.effects へ merge する（後勝ちで潰さない）。
  const punchFx = optBool(opts, 'punch-fx');
  if (punchFx !== undefined) {
    out.effects = { ...(out.effects || {}), punchFx: { enabled: punchFx } };
  }
  const zoom = optBool(opts, 'zoom');
  if (zoom !== undefined) {
    out.effects = { ...(out.effects || {}), zoom: { enabled: zoom } };
  }

  const camera = optBool(opts, 'camera');
  if (camera !== undefined) {
    out.effects = { ...(out.effects || {}), camera: { enabled: camera } };
  }
  const enhance = optBool(opts, 'enhance');
  if (enhance !== undefined) {
    out.effects = { ...(out.effects || {}), enhance: { enabled: enhance } };
  }

  if (opts['enhance-backend'] !== undefined) {
    out.effects = { ...(out.effects || {}), enhance: { ...(out.effects?.enhance || {}), backend: opts['enhance-backend'] } };
  }
  const enhanceCache = optBool(opts, 'enhance-cache');
  if (enhanceCache !== undefined) {
    out.effects = { ...(out.effects || {}), enhance: { ...(out.effects?.enhance || {}), cache: enhanceCache } };
  }

  const qc = optBool(opts, 'qc');
  if (qc !== undefined) {
    out.qc = { enabled: qc };
  }

  for (const [flag, key] of [
    ['title', 'title'],
    ['date', 'date'],
    ['serif', 'serif'],
    ['time', 'time'],
    ['progress', 'progress'],
  ]) {
    const enabled = optBool(opts, flag);
    if (enabled !== undefined) {
      out.telops = { ...(out.telops || {}), [key]: { enabled } };
    }
  }

  const opening = optBool(opts, 'opening');
  if (opening !== undefined) {
    out.endcaps = { ...(out.endcaps || {}), opening: { enabled: opening } };
  }
  const ending = optBool(opts, 'ending');
  if (ending !== undefined) {
    out.endcaps = { ...(out.endcaps || {}), ending: { enabled: ending } };
  }

  // --avoid-face / --no-avoid-face はセリフの顔回避のグローバル切り替え。
  // --no-serif などの telops フラグと同じ out.telops へ merge する（後勝ちで潰さない）。
  const serifTiming = optBool(opts, 'serif-timing');
  if (serifTiming !== undefined) {
    out.telops = { ...out.telops, serif: { ...out.telops?.serif, timing: { enabled: serifTiming } } };
  }
  const avoidFace = optBool(opts, 'avoid-face');
  if (avoidFace !== undefined) {
    out.telops = {
      ...(out.telops || {}),
      serif: { ...(out.telops?.serif || {}), avoidFace: { enabled: avoidFace } },
    };
  }

  return out;
}

function validateConfig(config) {
  const errors = [];
  const selectModes = new Set(['videoId', 'category', 'files']);
  const orders = new Set(['date', 'date-desc', 'stream', 'shuffle', 'as-listed']);
  const sources = new Set(['existing', 'cache']);
  const backgroundTypes = new Set(['video', 'image', 'solid', 'gradient']);

  if (!selectModes.has(config.select.mode)) errors.push(`select.mode が不正です: ${config.select.mode}`);
  if (!orders.has(config.select.order)) errors.push(`select.order が不正です: ${config.select.order}`);
  if (!sources.has(config.source)) errors.push(`source が不正です: ${config.source}`);
  if (!backgroundTypes.has(config.cards.background.type)) {
    errors.push(`cards.background.type が不正です: ${config.cards.background.type}`);
  }
  if (!/^\d+x\d+$/.test(String(config.output.resolution))) {
    errors.push(`output.resolution は WxH 形式で指定してください: ${config.output.resolution}`);
  }
  if (!Number.isFinite(Number(config.output.fps)) || Number(config.output.fps) <= 0) {
    errors.push(`output.fps が不正です: ${config.output.fps}`);
  }
  if (config.select.mode === 'videoId' && !config.select.videoId) {
    errors.push('select.mode=videoId では --videoId または select.videoId が必要です。');
  }
  if (config.select.mode === 'category' && config.select.categories.length === 0) {
    errors.push('select.mode=category では --category または select.categories が必要です。');
  }
  if (config.select.mode === 'files' && config.select.files.length === 0) {
    errors.push('select.mode=files では --files または select.files が必要です。');
  }
  if (!Array.isArray(config.select.exclude)) {
    errors.push('select.exclude は配列で指定してください。');
  }
  const dataDirValue = config.select.dataDir;
  if (dataDirValue != null && (typeof dataDirValue !== 'string' || dataDirValue === '' || path.isAbsolute(dataDirValue)
    || dataDirValue.split(/[\\/]/).includes('..'))) {
    errors.push(`select.dataDir はリポジトリ内の相対パスか null で指定してください: ${dataDirValue}`);
  }

  const split = config.output.split;
  if (split != null && (typeof split !== 'object' || !['stream', 'clip'].includes(split.by) || !Number.isFinite(split.minSec) || split.minSec < 0
    || (split.targetSec != null && (!Number.isFinite(split.targetSec) || split.targetSec <= 0))
    || (split.maxSec != null && (!Number.isFinite(split.maxSec) || split.maxSec < 1)))) {
    errors.push('output.split は {by: "stream" | "clip", minSec: 0以上の有限数, targetSec?: 正の有限数, maxSec?: 1以上の有限数かnull} または null で指定してください。');
  }
  if (typeof config.effects?.camera?.enabled !== 'boolean') {
    errors.push('effects.camera.enabled は boolean で指定してください。');
  }
  const reframe = config.effects?.reframe;
  if (!reframe || typeof reframe.enabled !== 'boolean' || !Number.isFinite(reframe.zoom) || reframe.zoom < 1 || reframe.zoom > 3
      || !Number.isInteger(reframe.frames) || reframe.frames < 1) {
    errors.push('effects.reframe は enabled(boolean), zoom(1〜3), frames(1以上の整数) を指定してください。');
  }
  for (const axis of ['x', 'y']) {
    if (reframe?.[axis] != null && (!Number.isFinite(reframe[axis]) || reframe[axis] < 0 || reframe[axis] > 1)) {
      errors.push(`effects.reframe.${axis} は null または 0〜1 で指定してください。`);
    }
  }
  if (!['largest', 'right'].includes(reframe?.pick)) {
    errors.push('effects.reframe.pick は largest / right で指定してください。');
  }
  if (!['blur', 'black'].includes(reframe?.fill)) {
    errors.push('effects.reframe.fill は blur / black で指定してください。');
  }
  for (const [key, min, max] of [['maxZoom', 1, 3], ['minFaceHeight', 0, 1]]) {
    if (!Number.isFinite(reframe?.[key]) || reframe[key] < min || reframe[key] > max) {
      errors.push(`effects.reframe.${key} は ${min}〜${max} で指定してください。`);
    }
  }
  for (const [axis, max] of [['x', 1], ['y', 0.5]]) {
    const value = reframe?.target?.[axis];
    if (!Number.isFinite(value) || value < 0 || value > max) {
      errors.push(`effects.reframe.target.${axis} は 0〜${max} で指定してください。`);
    }
  }
  for (const [name, layouts] of [['title', ['default', 'date-title']], ['serif', ['wrap', 'space-lines']]]) {
    if (!layouts.includes(config.telops[name]?.layout)) {
      errors.push(`telops.${name}.layout が不正です。`);
    }
  }
  const timing = config.telops.serif.timing;
  if (typeof timing?.enabled !== 'boolean' || !Number.isFinite(timing?.minShowSec) || timing.minShowSec <= 0) {
    errors.push('telops.serif.timing は enabled（boolean）と minShowSec（正の秒数）で指定してください。');
  }
  const popIn = config.telops.serif.popIn;
  if (typeof popIn?.enabled !== 'boolean' || !Number.isFinite(popIn?.from) || popIn.from < 0
      || !Number.isFinite(popIn?.peak) || popIn.peak < 1 || !Number.isFinite(popIn?.ms) || popIn.ms <= 0) {
    errors.push('telops.serif.popIn は enabled（boolean）、from（0以上）、peak（1以上）、ms（正の有限数）で指定してください。');
  }
  errors.push(...motionErrors(config.telops.serif.motion));
  const lineHeight = config.telops.serif.lineHeight;
  if (lineHeight != null && (!Number.isFinite(lineHeight) || lineHeight < 0.8 || lineHeight > 2)) {
    errors.push('telops.serif.lineHeight は 0.8〜2 の数か null で指定してください。');
  }
  const faceRange = config.telops.serif.faceRange;
  if (!faceRange || typeof faceRange.enabled !== 'boolean') {
    errors.push('telops.serif.faceRange.enabled は boolean で指定してください。');
  }
  for (const key of ['top', 'minHeight', 'maxHeight', 'fallbackBottom']) {
    if (!Number.isFinite(faceRange?.[key]) || faceRange[key] < 0 || faceRange[key] > 1) {
      errors.push(`telops.serif.faceRange.${key} は 0〜1 で指定してください。`);
    }
  }
  if (faceRange && (faceRange.minHeight <= 0 || faceRange.maxHeight < faceRange.minHeight || faceRange.top + faceRange.maxHeight > 1
      || faceRange.fallbackBottom <= faceRange.top)) {
    errors.push('telops.serif.faceRange は 0 < minHeight <= maxHeight、top + maxHeight <= 1、top < fallbackBottom にしてください。');
  }
  const anchor = config.telops.title.box?.anchor;
  if (anchor !== undefined && !['top', 'bottom'].includes(anchor)) {
    errors.push('telops.title.box.anchor は top / bottom で指定してください。');
  }
  validateSurvival(config, errors);
  validateAligns(config, errors);
  validateColors(config, errors);
  validateTitleOverrides(config, errors);
  validateEffects(config, errors);
  validateEnhance(config, errors);
  validateTransitions(config, errors);
  validateQc(config, errors);

  if (errors.length > 0) {
    throw new Error(errors.map((line) => `- ${line}`).join('\n'));
  }
}

// 生存時間の設定は CLI と設定エディタで同じ制約を使う。
function validateSurvival(config, errors) {
  errors.push(...songConfigErrors(config.telops.song));
  const telop = config.telops.survival;
  const card = config.endcaps.survival;
  for (const [name, spec] of [['telops.survival', telop], ['endcaps.survival', card]]) {
    if (typeof spec?.enabled !== 'boolean') {
      errors.push(`${name}.enabled は boolean で指定してください。`);
    }
  }
  for (const key of ['pastOpacity', 'panelOpacity']) {
    if (!Number.isFinite(telop?.[key]) || telop[key] < 0 || telop[key] > 1) {
      errors.push(`telops.survival.${key} は 0〜1 で指定してください。`);
    }
  }
  for (const key of ['x', 'y', 'w', 'h']) {
    const value = telop?.graph?.[key];
    if (!Number.isFinite(value) || value < 0 || value > 1 || (['w', 'h'].includes(key) && value === 0)) {
      errors.push(`telops.survival.graph.${key} は出力に対する比率で指定してください（幅と高さは正数）。`);
    }
  }
  if (!Number.isFinite(card?.duration) || card.duration <= 0) {
    errors.push('endcaps.survival.duration は正の秒数で指定してください。');
  }
  if (!Number.isInteger(card?.movingAverage) || card.movingAverage < 0) {
    errors.push('endcaps.survival.movingAverage は 0 以上の整数で指定してください。');
  }
  if (!['lastClip', 'cards'].includes(card?.background?.type)) {
    errors.push('endcaps.survival.background.type は lastClip / cards で指定してください。');
  }
}

function validateTransitions(config, errors) {
  const transitions = config.transitions || {};
  if (!['none', 'stream', 'all'].includes(transitions.mode)) {
    errors.push(`transitions.mode が不正です: ${transitions.mode}`);
  }
  if (transitions.type !== 'whip') {
    errors.push(`transitions.type が不正です: ${transitions.type}`);
  }
  for (const key of ['duration', 'shift', 'blur', 'audioFade']) {
    if (!Number.isFinite(Number(transitions[key] ?? 0)) || Number(transitions[key]) < 0) {
      errors.push(`transitions.${key} は 0 以上で指定してください: ${transitions[key]}`);
    }
  }
  if (transitions.audioFadeIn !== null && transitions.audioFadeIn !== undefined
    && !(Number(transitions.audioFadeIn) >= 0)) {
    errors.push(`transitions.audioFadeIn は 0 以上か null で指定してください: ${transitions.audioFadeIn}`);
  }
  const layout = config.endcaps.ending?.layout;
  if (layout !== undefined && !['default', 'endscreen'].includes(layout)) {
    errors.push(`endcaps.ending.layout が不正です: ${layout}`);
  }
  const openingLayout = config.endcaps.opening?.layout;
  if (openingLayout !== undefined && !['default', 'theater'].includes(openingLayout)) {
    errors.push(`endcaps.opening.layout が不正です: ${openingLayout}`);
  }
  const theater = config.endcaps.opening?.theater;
  if (openingLayout === 'theater') {
    for (const key of ['openAt', 'openSec', 'titleSize']) {
      if (!(Number(theater?.[key]) > 0)) {
        errors.push(`endcaps.opening.theater.${key} は 0 より大きくしてください: ${theater?.[key]}`);
      }
    }
    const styles = theater?.lineStyles;
    if (styles != null && (!Array.isArray(styles) || styles.some((name) => !['plain', 'gold', 'silver', 'plate'].includes(name)))) {
      errors.push(`endcaps.opening.theater.lineStyles は plain / gold / silver / plate の配列で指定してください: ${JSON.stringify(styles)}`);
    }
    if (!Array.isArray(theater?.se) || theater.se.some((se) => !se?.file || !(Number(se.at ?? 0) >= 0))) {
      errors.push('endcaps.opening.theater.se は [{ file, at, volume }] の配列で指定してください。');
    }
  }
  const chaptersBy = config.summary?.chapters?.by;
  if (chaptersBy !== undefined && !['clip', 'stream', 'quarter', 'progress'].includes(chaptersBy)) {
    errors.push(`summary.chapters.by が不正です: ${chaptersBy}`);
  }
  // チャプターは YouTube の概要欄用で、YouTube は各 10 秒以上を要求する。短くすると概要欄のチャプターが無効になる。
  for (const [key, value, allowed] of [
    ['summary.chapters.fallback', config.summary?.chapters?.fallback, ['quarter', 'none']],
    ['summary.sourcesOverflow', config.summary?.sourcesOverflow, ['comment', 'keep']],
    ['summary.commentClips', config.summary?.commentClips, ['all', 'serif']],
  ]) {
    if (value !== undefined && !allowed.includes(value)) {
      errors.push(`${key} が不正です: ${value}`);
    }
  }
  if (typeof config.summary?.sourcesCommentNote !== 'string') {
    errors.push('summary.sourcesCommentNote は文字列で指定してください。');
  }
  const progressStep = config.summary?.chapters?.progressStep;
  if (progressStep !== undefined && (!Number.isInteger(progressStep) || progressStep < 1)) {
    errors.push('summary.chapters.progressStep は 1 以上の整数で指定してください。');
  }
  const progressLabel = config.summary?.chapters?.progressLabel;
  if (progressLabel !== undefined && typeof progressLabel !== 'string') {
    errors.push('summary.chapters.progressLabel は文字列で指定してください。');
  }

  const minSec = config.summary?.chapters?.minSec;
  if (minSec !== undefined && !(Number(minSec) >= YOUTUBE_MIN_CHAPTER_SEC)) {
    errors.push(`summary.chapters.minSec は ${YOUTUBE_MIN_CHAPTER_SEC} 以上で指定してください（YouTube のチャプターは各 ${YOUTUBE_MIN_CHAPTER_SEC} 秒以上）: ${minSec}`);
  }
}

function validateQc(config, errors) {
  const qc = config.qc || {};
  if (qc.allowEmptySerif !== undefined && typeof qc.allowEmptySerif !== 'boolean') {
    errors.push('qc.allowEmptySerif は boolean で指定してください。');
  }
  if (!Number.isFinite(Number(qc.signature?.sampleRate)) || Number(qc.signature?.sampleRate) <= 0) {
    errors.push(`qc.signature.sampleRate が不正です: ${qc.signature?.sampleRate}`);
  }
  if (!Number.isFinite(Number(qc.signature?.channels)) || Number(qc.signature?.channels) <= 0) {
    errors.push(`qc.signature.channels が不正です: ${qc.signature?.channels}`);
  }
  for (const [key, value] of Object.entries(qc.thresholds || {})) {
    if (!Number.isFinite(Number(value))) {
      errors.push(`qc.thresholds.${key} が不正です: ${value}`);
    }
  }
  if (!Number.isFinite(Number(qc.static?.maxSerifLines)) || Number(qc.static?.maxSerifLines) < 1) {
    errors.push(`qc.static.maxSerifLines は 1 以上で指定してください: ${qc.static?.maxSerifLines}`);
  }
}

function validateEffects(config, errors) {
  validatePunchFx(config.effects, errors);
  const zoomModes = new Set(['punch', 'full']);
  const focusModes = new Set(['face', 'fixed', 'center']);
  const zoom = config.effects?.zoom;
  if (!zoom) {
    return;
  }
  if (!zoomModes.has(zoom.mode)) {
    errors.push(`effects.zoom.mode が不正です: ${zoom.mode}`);
  }
  if (!Number.isFinite(Number(zoom.scale)) || Number(zoom.scale) <= 1 || Number(zoom.scale) > 3) {
    errors.push(`effects.zoom.scale は 1 より大きく 3 以下で指定してください: ${zoom.scale}`);
  }
  if (!Number.isFinite(Number(zoom.lead)) || Number(zoom.lead) < 0) {
    errors.push(`effects.zoom.lead は 0 以上で指定してください: ${zoom.lead}`);
  }
  if (!Number.isFinite(Number(zoom.minDuration)) || Number(zoom.minDuration) < 0) {
    errors.push(`effects.zoom.minDuration は 0 以上で指定してください: ${zoom.minDuration}`);
  }
  if (!Number.isFinite(Number(zoom.minStart)) || Number(zoom.minStart) < 0) {
    errors.push(`effects.zoom.minStart は 0 以上で指定してください: ${zoom.minStart}`);
  }
  if (!Number.isFinite(Number(zoom.minZoomDuration)) || Number(zoom.minZoomDuration) < 0) {
    errors.push(`effects.zoom.minZoomDuration は 0 以上で指定してください: ${zoom.minZoomDuration}`);
  }
  if (!focusModes.has(zoom.focus?.mode)) {
    errors.push(`effects.zoom.focus.mode が不正です: ${zoom.focus?.mode}`);
  }
  for (const axis of ['x', 'y']) {
    const value = Number(zoom.focus?.[axis]);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      errors.push(`effects.zoom.focus.${axis} は 0〜1 で指定してください: ${zoom.focus?.[axis]}`);
    }
  }
  if (!Number.isFinite(Number(zoom.focus?.frames)) || Number(zoom.focus?.frames) < 1) {
    errors.push(`effects.zoom.focus.frames は 1 以上で指定してください: ${zoom.focus?.frames}`);
  }
  if (!Number.isFinite(Number(zoom.analysis?.window)) || Number(zoom.analysis?.window) <= 0) {
    errors.push(`effects.zoom.analysis.window は 0 より大きい値で指定してください: ${zoom.analysis?.window}`);
  }
}

function validateEnhance(config, errors) {
  const enhance = config.effects?.enhance;
  if (!enhance) {
    return;
  }
  if (!['anime4k', 'realesrgan'].includes(enhance.backend)) {
    errors.push(`effects.enhance.backend が不正です: ${enhance.backend}`);
  }
  try {
    validateRealesrgan(enhance.realesrgan);
  } catch (err) {
    errors.push(err.message);
  }
  for (const key of ['restore', 'upscale']) {
    const value = enhance[key];
    if (value !== null && value !== undefined && !/^[A-Za-z0-9_.]+$/.test(String(value))) {
      errors.push(`effects.enhance.${key} はシェーダ名（例 Restore_CNN_M）または null で指定してください: ${value}`);
    }
  }
  if (!Number.isInteger(Number(enhance.minSourceHeight)) || Number(enhance.minSourceHeight) < 1) {
    errors.push(`effects.enhance.minSourceHeight は 1 以上の整数で指定してください: ${enhance.minSourceHeight}`);
  }
  if (enhance.shadersDir !== null && enhance.shadersDir !== undefined && typeof enhance.shadersDir !== 'string') {
    errors.push('effects.enhance.shadersDir は文字列または null で指定してください。');
  }
  for (const key of ['enabled', 'clampHighlights', 'required', 'cache']) {
    if (typeof enhance[key] !== 'boolean') {
      errors.push(`effects.enhance.${key} は true / false で指定してください: ${enhance[key]}`);
    }
  }
}

function validateAligns(config, errors) {
  const checks = [
    ['telops.title.align', config.telops.title.align],
    ['telops.date.align', config.telops.date.align],
    ['telops.time.align', config.telops.time.align],
    ['telops.serif.align', config.telops.serif.align],
    ['telops.progress.align', config.telops.progress.align],
    ['cards.index.align', config.cards.index.align],
  ];
  for (const [name, value] of checks) {
    if (!ALIGN[value]) errors.push(`${name} が不正です: ${value}`);
  }
  const overrides = config.telops.serif.alignOverrides ?? {};
  if (!isPlainObject(overrides)) {
    errors.push('telops.serif.alignOverrides はクリップ名（base）をキーにしたオブジェクトで指定してください。');
    return;
  }
  for (const [base, value] of Object.entries(overrides)) {
    if (!ALIGN[value]) {
      errors.push(`telops.serif.alignOverrides.${base} が不正です: ${value}`);
    }
  }
}

function validateColors(config, errors) {
  const candidates = [
    config.telops.title.color,
    config.telops.title.box?.fill,
    config.telops.date.color,
    config.telops.time.color,
    config.telops.serif.color,
    config.telops.serif.box?.fill,
    config.telops.serif.box?.border,
    config.telops.progress.color,
    config.telops.song?.tag?.fill,
    config.telops.song?.tag?.bar,
    config.telops.song?.tag?.barBack,
    config.telops.song?.lyrics?.unsung,
    config.telops.survival?.color,
    ...Object.values(config.telops.survival?.colors || {}),
    config.cards.background.color,
    config.cards.background.gradient?.c0,
    config.cards.background.gradient?.c1,
    config.cards.index.color,
    config.telops.serif.emphasis?.color,
    config.endcaps.ending?.endscreen?.frame?.color,
    config.endcaps.ending?.endscreen?.label?.color,
    ...[
      config.telops.title.outlines,
      config.telops.survival?.outlines,
      config.endcaps.survival?.outlines,
      config.telops.serif.outlines,
      config.endcaps.ending?.endscreen?.label?.outlines,
    ].flatMap((outlines) => (Array.isArray(outlines) ? outlines.map((item) => item?.color) : [])),
  ].filter(Boolean);
  for (const color of candidates) {
    try {
      rgbToAssBgr(color);
    } catch (err) {
      errors.push(err.message);
    }
  }
}

function validateTitleOverrides(config, errors) {
  const overrides = config.telops.title.overrides;
  if (!isPlainObject(overrides)) {
    errors.push('telops.title.overrides は videoId をキーにしたオブジェクトで指定してください。');
    return;
  }
  for (const [videoId, value] of Object.entries(overrides)) {
    if (typeof value !== 'string') {
      errors.push(`telops.title.overrides.${videoId} は文字列で指定してください。`);
    }
  }
}

export function outputSize(config) {
  const [width, height] = String(config.output.resolution).split('x').map((n) => Number(n));
  return { width, height, fps: Number(config.output.fps) };
}

function motionErrors(motion) {
  const errors = [];
  if (typeof motion?.enabled !== 'boolean' || (motion.rules != null && !Array.isArray(motion.rules))) {
    return ['telops.serif.motion は enabled（boolean）と rules（配列か null）で指定してください。'];
  }
  for (const [where, item] of [['default', motion.default ?? {}], ...(motion.rules ?? []).map((rule, i) => [`rules[${i}]`, rule])]) {
    for (const side of ['in', 'out']) {
      if (item?.[side] != null && !MOTION_EFFECTS.includes(item[side])) {
        errors.push(`telops.serif.motion.${where}.${side} は ${MOTION_EFFECTS.join(' / ')} か null で指定してください: ${item[side]}`);
      }
    }
    if (where === 'default') continue;
    try {
      if (typeof item?.match !== 'string' || !item.match) throw new Error('空');
      new RegExp(item.match, 'u');
    } catch (err) {
      errors.push(`telops.serif.motion.${where}.match は正規表現の文字列で指定してください: ${err.message}`);
    }
  }
  return errors;
}
