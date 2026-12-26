"""概要欄の下書きを書く: python3 scripts/same-spot/describe.py <名前>

題・説明・BGM・権利の表記は設定の description、元配信の題とチャンネルは sources から取る。
チャプターは全部を書き出した後の index.json（場面の始まり）と、場面の題（card / hours）から作る。
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def text(project, starts):
    d, clips, scenes = project['description'], project['clips'], project['scenes']
    clock = lambda t: f'{int(t) // 60}:{int(t) % 60:02d}'
    chapters = [(0, d['first'])]
    for scene, start in zip(scenes, starts):
        if scene['type'] == 'card' and not scene.get('title'):
            chapters.append((start, f"{scene['top']} {scene['main']}".replace('\n', '')))
        elif scene['type'] == 'hours':
            chapters.append((start, scene['top']))
    used = []
    for scene in scenes:
        used += [p['clip'] for p in scene['panes']] if scene['type'] == 'trio' else [scene['clip']] if scene['type'] == 'solo' else []
    videos = list(dict.fromkeys(clips[k]['video'] for k in used))
    out = ['# 概要欄の下書き', '', '## タイトル案', d['title'], '', '## 説明', d['body'], '', '## チャプター', *(f'{clock(t)} {name}' for t, name in chapters),
           '', '## BGM', d['bgm'], '', '## 元配信（敬称略）']
    for who, channel in d['channels'].items():
        mine = [v for v in videos if project['sources'][v]['who'] == who]
        out += ['', f'### {who}', f'チャンネル: {channel}', *(line for v in mine for line in (project['sources'][v]['title'], f'https://www.youtube.com/watch?v={v}'))]
    return '\n'.join(out + ['', *d.get('rights', []), ''])


if __name__ == '__main__':
    project = json.load(open(f'{ROOT}/scripts/same-spot/projects/{sys.argv[1]}.json'))
    index = json.load(open(f"{ROOT}/{project['work']}/work/index.json"))
    if len(index['starts']) != len(project['scenes']):
        sys.exit('場面の数が書き出しと合いません。先に全部を書き出してください。')
    file = f"{ROOT}/{project['output'][:-4]}.description-draft.md"
    open(file, 'w').write(text(project, index['starts'])); print(file)
