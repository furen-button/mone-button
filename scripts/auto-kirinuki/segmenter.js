// テロップを語の途中で折らないための文節の切れ目（kuromoji の品詞から）。
// 自立語（名詞・動詞・形容詞・副詞…）の前で切ってよく、助詞・助動詞・接尾・非自立はその前の語に付ける。
// 名詞が続く所（校長|先生）・数が続く所・接頭詞の後は切らない。記号の後はいつでも切ってよい。
import path from 'node:path';
import { createRequire } from 'node:module';
import kuromoji from 'kuromoji';

const require = createRequire(import.meta.url);
const INDEPENDENT = new Set(['名詞', '動詞', '形容詞', '副詞', '連体詞', '接続詞', '感動詞', '接頭詞', 'フィラー']);
let promise;

/** text（コードポイントの列として数える）の中で、その位置の前で折ってよい位置（1〜長さ-1）の Set を返す関数。 */
export function makeSegmenter(tokenizer) {
  return (text) => {
    const breaks = new Set();
    const tokens = tokenizer.tokenize(text);
    let pos = 0;
    let prev = null;
    for (const token of tokens) {
      const len = [...token.surface_form].length;
      if (prev && pos > 0) {
        const independent = INDEPENDENT.has(token.pos) && !['非自立', '接尾'].includes(token.pos_detail_1);
        const compoundNoun = prev.pos === '名詞' && token.pos === '名詞';
        const number = prev.pos_detail_1 === '数' && token.pos_detail_1 === '数';
        if (prev.pos === '記号' || (independent && !compoundNoun && !number && prev.pos !== '接頭詞')) {
          breaks.add(pos);
        }
      }
      pos += len;
      prev = token;
    }
    return breaks;
  };
}

/** kuromoji の辞書を読んで segmenter を返す（1 回だけ読む）。 */
export function loadSegmenter() {
  promise ??= new Promise((resolve, reject) => {
    const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
    kuromoji.builder({ dicPath }).build((error, tokenizer) => (error ? reject(error) : resolve(makeSegmenter(tokenizer))));
  });
  return promise;
}
