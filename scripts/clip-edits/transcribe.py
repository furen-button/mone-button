#!/usr/bin/env python3
"""クリップの mp4 をまとめて Whisper で文字起こしし、語の時刻付きの JSON を 1 本ずつ書く（モデルの読み込みは 1 回）。

  transcribe.py --out <dir> [--model large-v3] [--force] <mp4>...
"""
import argparse
import json
import os
import sys

import whisper

PROMPT = 'にじさんじの梢桃音、もねちの配信です。然るべき機関、天才、かしこい。'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--model', default='large-v3')
    parser.add_argument('--force', action='store_true')
    parser.add_argument('files', nargs='+')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    todo = []
    for file in args.files:
        out = os.path.join(args.out, os.path.splitext(os.path.basename(file))[0] + '.json')
        # 切り直したクリップ（mp4 の方が新しい）は起こし直す。
        if args.force or not os.path.exists(out) or os.path.getmtime(out) < os.path.getmtime(file):
            todo.append((file, out))
    print(f'文字起こし: {len(todo)} 本（済み {len(args.files) - len(todo)} 本）', flush=True)
    if not todo:
        return
    model = whisper.load_model(args.model)
    for i, (file, out) in enumerate(todo, 1):
        result = model.transcribe(file, language='ja', word_timestamps=True, initial_prompt=PROMPT,
                                  condition_on_previous_text=False, verbose=None)
        segments = [{
            'start': round(s['start'], 2), 'end': round(s['end'], 2), 'text': s['text'].strip(),
            'noSpeech': round(s['no_speech_prob'], 2), 'logprob': round(s['avg_logprob'], 2),
            'words': [{'w': w['word'], 's': round(w['start'], 2), 'e': round(w['end'], 2)} for w in s.get('words', [])],
        } for s in result['segments']]
        with open(out + '.part', 'w', encoding='utf-8') as f:
            json.dump({'model': args.model, 'segments': segments}, f, ensure_ascii=False, indent=1)
        os.replace(out + '.part', out)
        print(f'{i}/{len(todo)} {os.path.basename(file)}', flush=True)


if __name__ == '__main__':
    sys.exit(main())
