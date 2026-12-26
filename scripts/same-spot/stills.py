"""止め絵の一覧を作る: python3 scripts/same-spot/stills.py <名前> <出力.png> [clip,clip...]

ゲーム画面だけを、書き出しで止まるコマで並べる。目盛りは素材（1920x1080）の座標。spot（やられた本人の位置）を決めるのと、止まる瞬間の確認に使う。
"""
import json, os, subprocess as sp, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT = f'{ROOT}/assets/create-video/fonts/MPLUSRounded1c-Black.ttf'


def main(name, out, only=None):
    P = json.load(open(f'{ROOT}/scripts/same-spot/projects/{name}.json')); keys = [k for k, c in P['clips'].items() if 'death' in c and (not only or k in only)]
    def one(k):
        c = P['clips'][k]; x, y, w, h = c['game']; W, H = 480, 400; f = f'{out}.{k}.png'; s = c.get('spot')
        grid = ''.join(f",drawbox=x={(v - x) * W // w}:y=0:w=1:h={H}:color=white@0.35:t=fill,drawtext=fontfile={FONT}:text={v}:x={(v - x) * W // w + 2}:y={H - 16}:fontsize=13:fontcolor=white:box=1:boxcolor=black@0.6" for v in range((x // 100 + 1) * 100, x + w, 200))
        grid += ''.join(f",drawbox=x=0:y={(v - y) * H // h}:w={W}:h=1:color=white@0.35:t=fill,drawtext=fontfile={FONT}:text={v}:x=2:y={(v - y) * H // h + 1}:fontsize=13:fontcolor=white:box=1:boxcolor=black@0.6" for v in range((y // 100 + 1) * 100, y + h, 200))
        ring = f",drawbox=x={(s[0] - x) * W // w - 30}:y={(s[1] - y) * H // h - 30}:w=60:h=60:color=red:t=4" if s else ''
        sp.run(['ffmpeg', '-v', 'error', '-y', '-ss', f"{c['death'] - .017:.3f}", '-i', f"{ROOT}/{P['work']}/hd/{k}.mp4", '-frames:v', '1', '-vf',
                f"crop={w}:{h}:{x}:{y},scale={W}:{H}{grid}{ring},drawtext=fontfile={FONT}:text='{k} {c['who'][0]} {c['death']}{' 通過' if c.get('pass') else ''}':x=120:y=4:fontsize=22:fontcolor=yellow:box=1:boxcolor=black", f], check=True)
        return f
    files = list(ThreadPoolExecutor(8).map(one, keys)); n = len(files); cols = 4
    sp.run(['ffmpeg', '-v', 'error', '-y'] + sum([['-i', f] for f in files], []) + ['-filter_complex', f'xstack=inputs={n}:fill=black:layout=' + '|'.join(f'{(i % cols) * 480}_{(i // cols) * 400}' for i in range(n)), out], check=True)
    for f in files: os.remove(f)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3].split(',') if len(sys.argv) > 3 else None)
