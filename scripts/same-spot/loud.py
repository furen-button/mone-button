"""素材の中で大声の所を探す: python3 scripts/same-spot/loud.py <名前>

使っている範囲だけを 0.05 秒ごとに測り、その素材の声の中央値より大きい所を出す。字幕ごとの大きさも出すので、loud を付ける目安にする。
"""
import json, os, subprocess as sp, sys
from concurrent.futures import ThreadPoolExecutor
import array, math

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def levels(file):   # 0.05 秒ごとの dB。300〜3500Hz だけにして、BGM の低音や効果音の影響を減らす
    raw = sp.run(['ffmpeg', '-v', 'error', '-i', file, '-af', 'highpass=f=300,lowpass=f=3500', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], capture_output=True).stdout
    a = array.array('h', raw[:len(raw) // 2 * 2])
    return [10 * math.log10(sum(x * x for x in a[i:i + 400]) / 400 / 32768 ** 2 + 1e-9) for i in range(0, len(a) - 400, 400)]


def main(name):
    project = json.load(open(f'{ROOT}/scripts/same-spot/projects/{name}.json'))
    keys = list(dict.fromkeys(s['clip'] for s in project['scenes'] if s['type'] == 'solo'))
    with ThreadPoolExecutor(8) as pool:
        table = dict(zip(keys, pool.map(lambda k: levels(f"{ROOT}/{project['work']}/hd/{k}.mp4"), keys)))
    for n, scene in enumerate(project['scenes']):
        if scene['type'] != 'solo': continue
        lv = table[scene['clip']]; voiced = sorted(x for x in lv if x > -45); mid = voiced[len(voiced) // 2]
        peak = lambda a, b: sorted(lv[int(a * 20):int(b * 20) + 1] or [-90])[-3:][0] - mid   # 上から 3 番目（瞬間の雑音を除く）
        print(f"## {n} {scene['id']} {scene['clip']}")
        for sub in scene['subs']:
            print(f"  {peak(sub['from'], sub['to']):+5.1f} {sub['from']:.1f} {sub.get('style') or '-':5} {sub['text']!r}")
        for a, b in scene['cuts']:   # 字幕の無い大声
            t = a
            while t < b:
                if peak(t, t + .4) > 11 and not any(s['from'] - .2 <= t <= s['to'] for s in scene['subs']): print(f'  {peak(t, t + .4):+5.1f} {t:.1f} （字幕なし）')
                t += .4


if __name__ == '__main__':
    main(sys.argv[1])
