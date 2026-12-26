"""サムネイルの下書き（3 分割）を作る: python3 scripts/same-spot/thumb.py <名前>

設定の thumb から、サムネイル工房（thumb.html?base=<出力名>）で直せる層の JSON と画像を書く。すでに工房の保存があれば --force が無い限り触らない。
"""
import hashlib, json, os, re, shutil, subprocess as sp, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ASSETS = f'{ROOT}/output/thumbnail-assets'
WIDTH, TOP = 424, 160   # 1 人分の幅と、題字の帯の高さ
WHITE, BLACK = '#FFFFFF', '#140A12'


def ffmpeg(*args): return sp.run(['ffmpeg', '-nostdin', '-hide_banner', '-y', *args], capture_output=True, text=True, check=True).stderr


def asset(file):
    key = hashlib.md5(open(file, 'rb').read()).hexdigest(); os.makedirs(ASSETS, exist_ok=True); shutil.copyfile(file, f'{ASSETS}/{key}.png'); return f'image:{key}'


def text(key, name, value, x, y, size, color, outlines, **more):
    return dict(id=key, name=name, type='text', text=value, x=x, y=y, size=size, font=more.pop('font', 'Dela Gothic One'), weight=400, color=color, outlines=[dict(width=w, color=c) for w, c in outlines], letterSpacing=more.pop('letterSpacing', -2), **more)


def grade(a, b, angle=0, **more): return dict(type='linear', angle=angle, **{'from': a, 'to': b}, **more)


def main(name, force):
    P = json.load(open(f'{ROOT}/scripts/same-spot/projects/{name}.json')); T = P['thumb']; out = f"{ROOT}/{P['output'][:-4]}.thumbnail.json"
    if os.path.exists(out) and not force: sys.exit(f'{out} があります。作り直すなら --force')
    layers = [dict(id='base', name='下地', type='rect', x=0, y=0, w=1280, h=720, fill='#101018')]; tops = []
    with tempfile.TemporaryDirectory() as tmp:
        ffmpeg('-f', 'lavfi', '-i', 'color=black:s=280x280,format=rgba', '-frames:v', '1', '-vf',
               "geq=r='if(between(hypot(X-140,Y-140),108,124),235,255)':g='if(between(hypot(X-140,Y-140),108,124),20,255)':b='if(between(hypot(X-140,Y-140),108,124),30,255)':a='255*between(hypot(X-140,Y-140),101,131)'", f'{tmp}/ring.png')
        ring = asset(f'{tmp}/ring.png')
        for i, who in enumerate(T['panes']):
            c = P['clips'][who['clip']]; x0 = i * (WIDTH + 4); color = P['colors'][c['who']]; color = f'#{color[4:6]}{color[2:4]}{color[0:2]}'
            # ゲームは、やられた本人が輪の中に来るように切り出す
            zoom = who.get('zoom', 1.25); w = round(WIDTH / zoom); h = round((720 - TOP) / zoom); cx, cy = who.get('at', [WIDTH // 2, 82]); G = c['game']
            left = min(max(c['spot'][0] - cx / zoom, G[0]), G[0] + G[2] - w); upper = min(max(c['spot'][1] - cy / zoom, G[1]), G[1] + G[3] - h)
            ffmpeg('-ss', f"{c['death'] - .017:.3f}", '-i', f"{ROOT}/{P['work']}/hd/{who['clip']}.mp4", '-frames:v', '1', '-vf', f'crop={w}:{h}:{left:.0f}:{upper:.0f},eq=brightness=0.05:saturation=1.25,scale={WIDTH}:{720 - TOP}:flags=lanczos', f'{tmp}/g{i}.png')
            sx, sy = x0 + (c['spot'][0] - left) * zoom, TOP + (c['spot'][1] - upper) * zoom
            layers += [dict(id=f'game{i}', name=f"{c['who']}のゲーム", type='image', src=asset(f'{tmp}/g{i}.png'), x=x0 + WIDTH / 2, y=TOP + (720 - TOP) / 2, scale=1),
                       dict(id=f'tint{i}', name=f"{c['who']}の色", type='rect', x=x0, y=330, w=WIDTH, h=390, fill=grade(color + '00', color + 'FF'))]
            tops.append(dict(id=f'ring{i}', name=f"{c['who']}の輪", type='image', src=ring, x=round(sx), y=round(sy), scale=.62))
            # 顔: 余白を落とし、薄く残った背景を消す
            clean = "format=rgba,lutrgb=a='clip((val-120)*2.2,0,255)'" + (f",crop={who['crop']}" if who.get('crop') else '')
            box = re.findall(r'crop=(\d+:\d+:\d+:\d+)', ffmpeg('-loop', '1', '-i', f"{ROOT}/{who['face']}", '-frames:v', '3', '-vf', f'{clean},alphaextract,bbox=min_val=128', '-f', 'null', '-'))
            ffmpeg('-i', f"{ROOT}/{who['face']}", '-frames:v', '1', '-vf', f"{clean}{',crop=' + box[-1] if box else ''}", f'{tmp}/f{i}.png')
            fw, fh = map(int, sp.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f'{tmp}/f{i}.png'], capture_output=True, text=True).stdout.strip().split(','))
            # 隣の人の枠にはみ出さないよう、枠の幅で切る
            s = who['size'] / fw; cw = min(fw, int(WIDTH / s)); vis = min(fh, int((720 - who['top']) / s)); shift = int(min(max(0, fw / 2 - cw / 2 + who.get('dx', 0)), fw - cw))
            ffmpeg('-i', f'{tmp}/f{i}.png', '-frames:v', '1', '-vf', f'crop={cw}:{vis}:{shift}:0', f'{tmp}/F{i}.png')
            layers.append(dict(id=f'face{i}', name=c['who'], type='image', src=asset(f'{tmp}/F{i}.png'), x=x0 + (cw * s if who.get('left') else WIDTH) / 2, y=who['top'] + vis * s / 2, scale=round(s, 4), shadow=dict(blur=22, x=0, y=0, color='#000000B0'), filter=dict(blur=0, brightness=1.05)))
            tops.append(text(f'say{i}', f"{c['who']}のせりふ", who['say'], x0 + WIDTH / 2 + who.get('sayX', 0), 658, who.get('saySize', 78), WHITE, [(9, color), (6, BLACK), (5, WHITE)], align='center', rotation=-3))
        for i in (1, 2): layers.append(dict(id=f'bar{i}', name='仕切り', type='rect', x=i * (WIDTH + 4) - 7, y=TOP, w=10, h=720 - TOP, fill=WHITE))
        layers += tops
        layers.append(dict(id='band', name='題字の帯', type='rect', x=0, y=0, w=1280, h=TOP, fill=grade(*T['band'])))
        layers.append(dict(id='edge', name='帯の下の線', type='rect', x=0, y=TOP - 6, w=1280, h=10, fill='#FFE100'))
        a, b = T['title']
        layers.append(text('title-a', '題字（銀）', a['text'], a['x'], a['y'], a['size'], WHITE, [(10, BLACK), (7, WHITE)], align='left', skewX=6, gradient=grade('#FFFFFF', '#C4C8D8', scope='line'), scaleX=a.get('scaleX', 1)))
        layers.append(text('title-b', '題字（黄）', b['text'], b['x'], b['y'], b['size'], '#FFE100', [(10, BLACK), (7, WHITE)], align='left', skewX=6, gradient=grade('#FFF27A', '#FFB800', scope='line'), scaleX=b.get('scaleX', 1)))
    if T.get('tag'): layers.append(text('tag', 'ゲーム名', T['tag'], 1236, 78, 34, WHITE, [(5, BLACK)], align='center', lineHeight=1.05))
    json.dump(dict(version=1, size=dict(width=1280, height=720), layers=layers), open(out, 'w'), ensure_ascii=False, indent=1); print(out)


if __name__ == '__main__':
    main(sys.argv[1], '--force' in sys.argv)
