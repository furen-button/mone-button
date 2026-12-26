"""同じ場所のやられを 3 画面同時に見せる動画の書き出し（標準ライブラリと ffmpeg だけ）。

  python3 scripts/same-spot/build.py <名前>                 全部を書き出す（変わった場面だけ作り直す）
  python3 scripts/same-spot/build.py <名前> --scene 3,4     その場面だけ描く
  python3 scripts/same-spot/build.py <名前> --keys          場面ごとの書き出し先と、もう描いてあるかを JSON で出す
  python3 scripts/same-spot/build.py <名前> --prepare       調整ページ用の軽い映像と波形を作る

設定は projects/<名前>.json。時刻は、とくに書いていなければ素材 <work>/hd/<clip>.mp4 の先頭からの秒。
"""
import argparse, hashlib, json, math, os, random, re, subprocess as sp, sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import title
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
VERSION = 15   # 描き方を変えたら上げる（描いてある場面を使い回さない）
FONTS = f'{ROOT}/assets/create-video/fonts'
SE = f'{ROOT}/assets/create-video/se/'
BGM = f'{ROOT}/assets/create-video/bgm/'
BGM_LUFS = {'fast': -29, 'slow': -31, 'card': -23}
VENC = '-c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p -r 30 -c:a aac -b:a 192k -ar 48000 -ac 2 -video_track_timescale 15360'.split()
BT709 = 'scale=out_color_matrix=bt709:out_range=tv,setparams=colorspace=bt709'
YELLOW = '30D8FF'   # ASS は BGR
HOLD = .7           # 1 人の場面で、やられた絵を止めておく秒
CLOSE = {'trio': 1.9, 'solo': 2.1}   # やられた本人への寄り
FLAME = ('40F6FF', '30E0FF', '20B8FF', '1C84FF', '1C50FF', '2424F0')   # 叫びの文字の色（上から下へ。黄 → 赤）
PALE = ('FFFFFF', 'E0FFFF', 'A8FAFF', '70F4FF', '48ECFF', '30E0FF')   # 縁が赤い人の叫び（白 → 黄）。FLAME の赤は縁に溶けて読めない


def load(name):
    global P, CLIPS, SCENES, HD, W
    P = json.load(open(f'{HERE}/projects/{name}.json'))
    CLIPS, SCENES = P['clips'], P['scenes']
    HD, W = f"{ROOT}/{P['work']}/hd", f"{ROOT}/{P['work']}/work"
    os.makedirs(W, exist_ok=True)


# ---- ASS ----
def ts(t):
    t = max(0, t)
    return f'{int(t // 3600)}:{int(t // 60) % 60:02d}:{t % 60:05.2f}'


def style(n, f, s, o, bs=1, ol=9, sh=3, al=2, mv=44, p='FFFFFF'):
    return f'Style: {n},{f},{s},&H00{p},0,&H00{o},&H80000000,0,0,0,0,100,100,1,0,{bs},{ol},{sh},{al},40,40,{mv},1\n'


MAIN, BIG, GEKI = 'GenEi Gothic P Heavy', 'RocknRoll One', 'Tamanegi Kaisho Geki FreeVer 7'   # 通常・太字・叫び
GEKI_FS = .87   # 玉ねぎ楷書は同じ fs でも大きく出るので、ほかの書体と見た目の大きさをそろえる


def br(text): return text.replace('\n', '\\N')


def geki_fs(size): return round(size * GEKI_FS)


def geki(text): return br(text.replace('〜', '～'))   # 玉ねぎ楷書の「〜」（U+301C）は字形が空で、消えてしまう


HEAD = ('[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\nScaledBorderAndShadow: yes\n[V4+ Styles]\n'
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
        + style('S', MAIN, 84, '201010') + style('B', BIG, 124, '201010', ol=13, sh=5) + style('N', MAIN, 54, '000000', 3, 12, 0, 7)
        + style('O', GEKI, geki_fs(150), '1E1EC8', ol=12, sh=0, al=5) + style('T', GEKI, geki_fs(170), '1E1EC8', ol=16, sh=6, al=5) + style('H', BIG, 170, '1E1EC8', ol=16, sh=6, al=5) + style('K', MAIN, 64, '201010', ol=8, sh=0, al=5, p='40E8FF')
        + '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n')


def line(layer, a, b, s, text):
    return f'Dialogue: {layer},{ts(a)},{ts(b)},{s},,0,0,0,,{text}\n'


def units(text):
    return max(sum(.55 if ord(c) < 256 else 1 for c in row) for row in text.split('\n')) or 1


def rays(a, b, alpha='40', seed=1):
    rnd, out, t = random.Random(seed), '', a
    while t < b - .01:
        q = ''
        for _ in range(46):
            th = rnd.random() * 2 * math.pi; w = rnd.uniform(.006, .022); r = rnd.uniform(.72, 1.0)
            pts = [(960 + 1250 * math.cos(th + w), 540 + 1250 * math.sin(th + w)), (960 + 1250 * math.cos(th - w), 540 + 1250 * math.sin(th - w)), (960 + 1000 * r * math.cos(th), 540 + 620 * r * math.sin(th))]
            q += 'm %d %d l %d %d %d %d ' % tuple(int(v) for c in pts for v in c)
        out += line(1, t, min(b, t + .07), 'S', f'{{\\an7\\pos(0,0)\\bord0\\shad0\\1c&HFFFFFF&\\1a&H{alpha}&\\p1}}{q}')
        t += .07
    return out


def shake(ms, c=0):
    return ''.join(f'\\t({k * 50},{k * 50 + 50},\\frz{(c + (3 if k % 2 else -3) * (1 - k * 50 / ms)):.1f})' for k in range(ms // 50))


def clamp(v, a, b):
    return min(b, max(a, v))


def place(u, v, w, h, z):
    """(u, v) を中心に z 倍に寄ったとき、(u, v) が画面のどこに来るか（端では中心からずれる）"""
    return (u - clamp(u - w / z / 2, 0, w - w / z)) * z, (v - clamp(v - h / z / 2, 0, h - h / z)) * z


def ring(a, b, x, y, r):
    q = 'm {0} 0 b {0} {1} {1} {0} 0 {0} b -{1} {0} -{0} {1} -{0} 0 b -{0} -{1} -{1} -{0} 0 -{0} b {1} -{0} {0} -{1} {0} 0'.format(r, int(r * .5523))
    out = ''
    for bord, color in ((13, 'FFFFFF'), (8, '1E1EF0')):
        out += line(3, a, b, 'S', f'{{\\an7\\pos({x:.0f},{y:.0f})\\shad0\\1a&HFF&\\3c&H{color}&\\bord{bord}\\fscx260\\fscy260\\t(0,130,\\fscx100\\fscy100)\\p1}}{q}')
    return out


def lens(src, out, x, y, rad, w, h, on):
    """輪の中だけ色を残し、外は暗い白黒にする（on は効かせる時間の式）"""
    x0, y0 = int(clamp(x - rad, 0, w - 2 * rad)), int(clamp(y - rad, 0, h - 2 * rad))
    return (f"[{src}]split[{out}a][{out}b];[{out}a]hue=s=0.1:enable='{on}',eq=brightness=-0.16:enable='{on}'[{out}c];"
            f"[{out}b]crop={2 * rad}:{2 * rad}:{x0}:{y0},format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(lt(hypot(X-{x - x0:.0f},Y-{y - y0:.0f}),{rad}),255,0)'[{out}d];[{out}c][{out}d]overlay={x0}:{y0}:enable='{on}',format=yuv420p[{out}]")


def dots(D, i, n):   # 仕切りの下に出す、今どこまで来たか
    out, circle = '', 'm 16 0 b 16 9 9 16 0 16 b -9 16 -16 9 -16 0 b -16 -9 -9 -16 0 -16 b 9 -16 16 -9 16 0'
    for q in range(n):
        x = 960 + (q - (n - 1) / 2) * 130; now = q == i
        color, size = ('FFFFFF', 100) if q > i else (YELLOW, 100) if not now else ('1E1EF0', 190)
        if q: out += line(1, 0, D, 'S', f"{{\\an7\\pos({x - 130:.0f},957)\\bord0\\shad0\\1c&H{'FFFFFF' if q > i else YELLOW}&\\1a&H{'90' if q > i else '00'}&\\p1}}m 0 0 l 130 0 130 6 0 6")
        out += line(2 + now, 0, D, 'S', f"{{\\an7\\pos({x:.0f},960)\\bord5\\shad0\\1c&H{color}&\\fscx{size}\\fscy{size}{chr(92) + 't(0,250,' + chr(92) + 'fscx290' + chr(92) + 'fscy290)' + chr(92) + 't(250,500,' + chr(92) + 'fscx190' + chr(92) + 'fscy190)' if now else ''}\\p1}}{circle}")
    return out


def fill(color):   # 文字の塗りと縁。縁が赤い人は、塗りを白 → 黄、縁を濃い赤にして読みやすくする
    b, g, r = (int(color[i:i + 2], 16) for i in (0, 2, 4))
    return (PALE, ''.join(f'{round(v * .65):02X}' for v in (b, g, r))) if r > 180 and g < 110 and b < 140 else (FLAME, color)


def yell(a, b, text, x, y, size, color, seed=1, layer=5):
    """叫びの文字: 黄 → 赤に塗り分け、赤と水色にずらした影を付けて、出ている間ずっと揺らす"""
    rnd, out, rows, k = random.Random(seed), '', geki(text).split('\\N'), 0; paint, color = fill(color)
    while a + k * .05 < b - .01:
        s, e = a + k * .05, min(b, a + k * .05 + .05); amp = max(.3, 1 - k / 14) * size * .055; pop = 100 + max(0, 60 - k * 30)
        dx, dy, rot = rnd.uniform(-amp, amp), rnd.uniform(-amp, amp), -3 + rnd.uniform(-1, 1) * max(.4, 2.4 - k * .15)
        for i, row in enumerate(rows):
            cy = y + (i - (len(rows) - 1) / 2) * size * .98 + dy; cx = x + dx
            base = f'\\an5\\frz{rot:.1f}\\org({x:.0f},{y:.0f})\\fs{geki_fs(size)}\\fscx{pop}\\fscy{pop}\\shad0\\fsp{size * .05:.0f}'
            for ox, c in ((-size * .05, '2A2AFF'), (size * .05, 'FFE030')):
                out += line(layer, s, e, 'T', f'{{{base}\\pos({cx + ox:.1f},{cy:.1f})\\1c&H{c}&\\3c&H{c}&\\bord{size * .06:.1f}\\alpha&H50&}}{row}')
            out += line(layer + 1, s, e, 'T', f'{{{base}\\pos({cx:.1f},{cy:.1f})\\3c&HFFFFFF&\\bord{size * .115:.1f}}}{row}')
            out += line(layer + 2, s, e, 'T', f'{{{base}\\pos({cx:.1f},{cy:.1f})\\3c&H{color}&\\bord{size * .075:.1f}}}{row}')
            top, step = cy - size * .36 * pop / 100, size * .72 * pop / 100 / len(paint)
            for q, c in enumerate(paint):
                y0 = 0 if q == 0 else top + q * step; y1 = 1080 if q == len(paint) - 1 else top + (q + 1) * step
                out += line(layer + 3, s, e, 'T', f'{{{base}\\pos({cx:.1f},{cy:.1f})\\clip(0,{y0:.0f},1920,{y1:.0f})\\1c&H{c}&\\bord0}}{row}')
        k += 1
    return out


# ---- 音 ----
def ff(args):
    r = sp.run(['ffmpeg', '-nostdin', '-hide_banner', '-v', 'error', '-y'] + args, capture_output=True, text=True)
    if r.returncode or r.stderr.strip():
        print('!!', r.stderr[-900:], file=sys.stderr, flush=True)
    return r.returncode == 0


def probe(args):
    return sp.run(['ffmpeg', '-nostdin', '-hide_banner'] + args + ['-f', 'null', '-'], capture_output=True, text=True).stderr


@lru_cache(None)
def peak(name):
    return float(re.findall(r'max_volume: (-?[\d.]+)', probe(['-i', SE + name + '.mp3', '-af', 'volumedetect']))[0])


@lru_cache(None)
def gain(clip, segs, to=-17):   # 使う範囲だけで測ってそろえる。場面の中では 1 つの値
    g = ''.join(f'[0:a]atrim={x}:{y},asetpts=PTS-STARTPTS[a{q}];' for q, (x, y) in enumerate(segs)) + ''.join(f'[a{q}]' for q in range(len(segs))) + f'concat=n={len(segs)}:v=0:a=1,ebur128'
    level = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', probe(['-i', f'{HD}/{clip}.mp4', '-filter_complex', g]))[-1])
    return max(-14, min(18, to - level))


def mix_se(sounds, first, base):
    inp, g = [], ''
    for q, (t, name, db, length) in enumerate(sounds):
        inp += ['-i', SE + name + '.mp3']
        g += f';[{first + q}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=duration={length},afade=out:st={max(0, length - .15):.2f}:d=0.15,volume={db - peak(name):.1f}dB,adelay={int(t * 1000)}:all=1,apad[s{q}]'
    return inp, g + f';[{base}]' + ''.join(f'[s{q}]' for q in range(len(sounds))) + f'amix=inputs={len(sounds) + 1}:duration=first:normalize=0,alimiter=limit=0.84:level=false[ao]'


# ---- 場面 ----
def who(clip):
    name = CLIPS[clip]['who']
    return name, P['colors'][name]


def trio_len(e):
    return (0 if e.get('ending') else max(CLIPS[p['clip']]['death'] - p['start'] for p in e['panes'])) + e['tail']


def duration(e):
    return trio_len(e) if e['type'] == 'trio' else sum(b - a for a, b in e['cuts']) if e['type'] == 'solo' else e['duration']


def trio(n, e, out):
    D, a, sounds, inp, g, end = trio_len(e), HEAD, [], [], '', e.get('ending'); still = []
    for c, p in enumerate(e['panes']):
        k, s = p['clip'], p['start']
        clip = CLIPS[k]; name, col = who(k); passed = clip.get('pass')
        o = clip['death'] - s if not end else D + 9
        x, y, w = clip['face']; G = clip['game']; fh = int(w * .84375) // 2 * 2
        inp += ['-ss', str(s), '-t', f'{D + .3:.2f}', '-i', f'{HD}/{k}.mp4']
        # 止めるのはゲームだけ。顔は動かしたまま、反応を見せる
        # 止める絵は素材から 1 コマだけ直に取る（やられた絵は 1〜2 コマごとに点滅するので、30fps に間引いた後では別の絵になる）
        still.extend([] if end else ['-ss', f"{clip['death'] - .017:.3f}", '-t', '0.2', '-i', f'{HD}/{k}.mp4'])
        shape = f'crop={G[2]}:{G[3]}:{G[0]}:{G[1]},scale=1280:1080:flags=lanczos,setsar=1'
        spot, near, rad = clip.get('spot'), 1, clip.get('ring', 88)
        if spot and not end and not passed:
            near = CLOSE['trio']; u, v = (spot[0] - G[0]) * 1280 / G[2], (spot[1] - G[1]) * 1080 / G[3]
            close = f":z='1+{near - 1:.2f}*gte(on/30,{o - .001:.3f})':x='{u:.0f}-iw/zoom/2':y='{v:.0f}-ih/zoom/2'"
            sx, sy = (q / 2 for q in place(u, v, 1280, 1080, near))
        else: close = ":z='1'"
        loud = [(max(0, t['from'] - s), min(D, t['to'] - s)) for t in e['subs'] if t['pane'] == c and t.get('style') == 'yell']
        on = '+'.join(f'between(on/30,{q0:.3f},{q1:.3f})' for q0, q1 in loud) or '0'
        g += (f"[{c}:v]fps=30,trim=duration={D:.3f},setpts=PTS-STARTPTS,split[g{c}][f{c}];[g{c}]{shape}[gl{c}];"
              + (f"[gl{c}]null[gs{c}];" if end else f"[{3 + c}:v]trim=end_frame=1,{shape},loop=-1:1,setpts=N/30/TB[gp{c}];[gl{c}][gp{c}]overlay=enable='gte(t,{o - .001:.3f})'[gs{c}];")
              + f"[gs{c}]zoompan=d=1:fps=30:s=640x540{close}[gz{c}];" + (lens(f'gz{c}', f'gg{c}', sx, sy, rad, 640, 540, f'gte(t,{o:.3f})') if near > 1 else f"[gz{c}]null[gg{c}]") + ";"
              f"[f{c}]crop={w}:{fh}:{x}:{y},scale=1280:1080:flags=lanczos,setsar=1,zoompan=d=1:fps=30:s=640x540:z='1+0.22*min(1,{on})':x='iw/2-iw/zoom/2+24*sin(on*2.7)*min(1,{on})':y='ih*0.45-ih/zoom/2+18*sin(on*3.9)*min(1,{on})'[ff{c}];"
              f"[gg{c}][ff{c}]vstack,setsar=1,drawbox=color=white@0.5:t=fill:enable='between(t,{o:.3f},{o + .066:.3f})'[c{c}];")
        g += (f"[{c}:a]aresample=48000,aformat=channel_layouts=stereo,volume={gain(k, ((s, s + min(o + .9, D)),), -20):.1f}dB,afade=in:d=0.1"
              + (f",afade=out:st={o + .75:.2f}:d=0.35" if not end else '') + f",apad,atrim=duration={D:.3f}[a{c}];")
        cx = 320 + 640 * c
        a += line(5, 0, D, 'N', f'{{\\an5\\pos({cx},540)\\3c&H{col}&}}{name}')
        for t in e['subs']:
            if t['pane'] == c and t.get('style') == 'yell':
                two = '\n' in t['text']; size = min(120 if two else 150, int(600 / units(t['text'])))
                a += yell(max(0, t['from'] - s), min(D, t['to'] - s), t['text'], cx, 1000 - size * (.95 if two else .45), size, col, n + c)
            elif t['pane'] == c:
                a += line(3, max(0, t['from'] - s), min(D, t['to'] - s), 'S', f"{{\\an2\\pos({cx},1050)\\3c&H{col}&\\fs{min(58, int(590 / units(t['text'])))}\\bord7}}{br(t['text'])}")
        if c == 0:
            for t in e['subs']:
                if t['pane'] is None:
                    a += line(6, t['from'], t['to'], 'H', f"{{\\pos(960,130)\\fs{min(130, int(1500 / units(t['text'])))}\\1c&H{YELLOW}&\\fscx140\\fscy140\\t(0,110,\\fscx100\\fscy100)}}{br(t['text'])}")
        if not end:
            miss_y = clip.get('missY', 275 if near == 1 else 95 if sy >= 260 else 410)
            if near > 1: a += ring(o, D, 640 * c + sx, sy, rad)
            tail = f'\\1c&H{YELLOW}&\\3c&H201010&' if passed else shake(400, -8)
            a += line(4, o, D, 'O', f"{{\\pos({cx},{miss_y})\\fscx190\\fscy190\\t(0,110,\\fscx100\\fscy100){tail}}}{'通過！' if passed else geki(clip.get('miss', 'ミス！'))}")
            if near > 1 and clip.get('cause'):
                cy = (440 if sy < 320 else 225) if sy >= 260 else 60 if sy > 190 else 300
                a += line(4, o + .15, D, 'K', f"{{\\pos({cx},{cy})\\fs62\\bord9\\fscx140\\fscy140\\t(0,110,\\fscx100\\fscy100)}}{clip['cause']}")
            sounds.append((o, '和太鼓でカカッ' if passed else '和太鼓でドン', -9, 1.4))
    if e.get('caption'):
        a += rays(D - 1.5, D - .8, '50', n) + line(6, D - 1.5, D, 'H', f"{{\\pos(960,985)\\fs{min(150, int(1650 / units(e['caption'])))}\\1c&H{YELLOW}&\\fscx160\\fscy160\\t(0,110,\\fscx100\\fscy100)}}{br(e['caption'])}")
        sounds.append((D - 1.5, '和太鼓でドドン', -9, 1.5))
    if end:
        sounds.append((.05, '歓声と拍手', -24, 5))
    ass = f'{out}.ass'; open(ass, 'w').write(a); i2, se = mix_se(sounds, 3 if end else 6, 'a')
    fc = g + f"[c0][c1][c2]hstack=3,drawbox=x=637:w=6:h=1080:color=white:t=fill,drawbox=x=1277:w=6:h=1080:color=white:t=fill,{BT709},ass={ass}:fontsdir={FONTS}[v];[a0][a1][a2]amix=inputs=3:normalize=0[a]" + se
    return ff(inp + still + i2 + ['-filter_complex', fc, '-map', '[v]', '-map', '[ao]', '-t', f'{D:.3f}'] + VENC + [out])


def next_clip(n):
    """カードの後ろにぼかして敷く、次の場面の映像"""
    for e in SCENES[n + 1:]:
        if e['type'] == 'solo':
            return e['clip'], e['cuts'][0][0]
        if e['type'] == 'trio':
            return e['panes'][1]['clip'], e['panes'][1]['start']
    e = next(x for x in SCENES if x['type'] == 'trio')
    return e['panes'][1]['clip'], e['panes'][1]['start']


def card(n, e, out):
    if e.get('look'): return title.render(sys.modules[__name__], e, out)
    D, big = e['duration'], e.get('title')
    size = min(190, int(1650 / units(e['main'])))
    yellow = f'\\1c&H{YELLOW}&' if big else ''
    a = (HEAD + (rays(0, .5, '70', n) if big else '') + line(2, 0, D, 'H', f"{{{yellow}\\pos(960,540)\\fs{size}\\fscx130\\fscy130\\t(0,130,\\fscx100\\fscy100)}}{br(e['main'])}")
         + line(1, 0, D, 'K', f"{{\\pos(960,{230 if big else 350})}}{br(e['top'])}") + line(1, .3, D, 'K', f"{{\\pos(960,{860 if big else 740})\\1c&HFFFFFF&\\fs52}}{br(e['sub'])}"))
    steps = [q for q, x in enumerate(SCENES) if x['type'] == 'card' and not x.get('title')]
    if not big and len(steps) > 1: a += dots(D, steps.index(n), len(steps))
    ass = f'{out}.ass'; open(ass, 'w').write(a); k, s = next_clip(n)
    G = CLIPS[k]['game']; h = int(G[2] * 9 / 16) // 2 * 2
    return ff(['-ss', str(max(0, CLIPS[k].get('death', s + 2) - 2)), '-t', str(D + .5), '-i', f'{HD}/{k}.mp4', '-i', SE + '和太鼓でドドン.mp3', '-filter_complex',
               f"[0:v]fps=30,crop={G[2]}:{h}:{G[0]}:{G[1] + (G[3] - h) // 2},scale=1920:1080,setsar=1,boxblur=7,eq=brightness=-0.17,trim=duration={D},{BT709},ass={ass}:fontsdir={FONTS}[v];[1:a]aresample=48000,volume={-14 if big else -10}dB,apad,atrim=duration={D}[a]",
               '-map', '[v]', '-map', '[a]', '-t', str(D)] + VENC + [out])


def hours(n, e, out):
    D, sounds = e['duration'], []
    a = HEAD + line(2, 0, D, 'K', f"{{\\pos(960,170)\\fs76}}{br(e['top'])}")
    for i, (name, value) in enumerate(e['rows']):
        t = .4 + i * .75; y = 370 + i * 165; last = i == len(e['rows']) - 1
        a += (line(2, t, D, 'S', f"{{\\an4\\pos(330,{y})\\fs92\\3c&H{P['colors'][name]}&}}{name}")
              + line(3, t + .2, D, 'B', f"{{\\an6\\pos(1600,{y})\\fs{150 if last else 118}\\1c&H40E8FF&\\fscx150\\fscy150\\t(0,110,\\fscx100\\fscy100)}}{value}"))
        sounds.append((t + .2, '和太鼓でドドン' if last else '和太鼓でカカッ', -12, 1.2))
    a += line(2, 3.0, D, 'K', f"{{\\pos(960,900)\\1c&HFFFFFF&\\fad(150,0)}}{br(e['main'])}") + line(2, 3.0, D, 'K', f"{{\\pos(960,1010)\\fs36\\bord5\\1c&HD0D0D0&\\fad(150,0)}}{br(e['sub'])}")
    sounds.append((3.0, '歓声と拍手', -18, 2.6))
    ass = f'{out}.ass'; open(ass, 'w').write(a); i2, se = mix_se(sounds, 2, 'a')
    k, s = e['back']
    return ff(['-ss', str(s), '-i', f'{HD}/{k}.mp4', '-f', 'lavfi', '-t', str(D), '-i', 'anullsrc=r=48000:cl=stereo'] + i2 + ['-filter_complex',
               f"[0:v]select=eq(n\\,0),scale=1920:1080,boxblur=24,eq=brightness=-0.3:saturation=0.7,loop=-1:1,setpts=N/30/TB,fps=30,trim=duration={D},{BT709},ass={ass}:fontsdir={FONTS},fade=out:st={D - .5}:d=0.5[v];[1:a]anull[a]" + se,
               '-map', '[v]', '-map', '[ao]', '-t', str(D)] + VENC + [out])


def mapper(cuts):
    """素材の秒 → 場面の中の秒"""
    def m(t):
        o = 0
        for a, b in cuts:
            if t < a: return o
            if t <= b: return o + t - a
            o += b - a
        return o
    return m


def solo_death(e):
    clip = CLIPS[e['clip']]; t = clip.get('death')
    return t if t is not None and not clip.get('pass') and any(a <= t <= b for a, b in e['cuts']) else None


def solo(n, e, out):
    k, cuts = e['clip'], e['cuts']
    name, own = who(k); c = own; m = mapper(cuts); D = duration(e); sounds = []
    a = HEAD + line(0, 0, D, 'N', f'{{\\pos(34,34)\\3c&H{c}&}}{name}')
    for t in e['subs']:
        x, st = t['text'], t.get('style', '')
        s2, t2 = m(t['from']), m(t['to']); two = '\n' in x
        c = P['colors'][t['who']] if t.get('who') else own   # 2 人の配信では、しゃべっている人の色にする
        if t2 - s2 < .15:
            print('短い字幕', k, x, file=sys.stderr)
        if st == 'yell':
            duo = len({q['who'] for q in CLIPS.values() if q['video'] == CLIPS[k]['video']}) > 1; mid = 960
            size = min(160 if two else 190 if duo else 215, int((1250 if duo else 1700) / units(x)))
            if duo:   # 2 人が並ぶ配信では、叫んだ人の下に出す
                fc = next(q['face'] for q in CLIPS.values() if q['video'] == CLIPS[k]['video'] and q['who'] == (t.get('who') or name)); half = units(x) * size / 2 + 50
                mid = clamp(place(fc[0] + fc[2] / 2, 700, 1920, 1080, 2.1)[0], half, 1920 - half)
            a += yell(s2, t2, x, mid, (885 if two else 930 - round(size * .13)), size, c, n); continue
        if st == 'full':
            size = min(300, int(1800 / units(x)))
            a += rays(s2, min(t2, s2 + .9), '50', n) + line(4, s2, t2, 'T', f'{{\\pos(960,{790 if two else 860})\\3c&H{c}&\\fs{geki_fs(min(size, 200) if two else size)}\\frz-4\\fscx170\\fscy170\\t(0,110,\\fscx100\\fscy100){shake(700, -4)}}}{geki(x)}')
            sounds.append((s2, 'パパッ', -13, 1)); continue
        big = st == 'big'
        size = min((112 if two else 124) if big else 60 if st == 'small' else 84, int(1720 / units(x)))
        a += line(1, s2, t2, 'B' if big else 'S', f'{{\\1a&HFF&\\3c&H000000&\\3a&H50&\\shad0\\bord{24 if big else 19}\\blur9\\fs{size}}}' + br(x))
        a += line(2, s2, t2, 'B' if big else 'S', f'{{\\3c&H{c}&\\fs{size}' + ('\\fscx125\\fscy125\\t(0,90,\\fscx100\\fscy100)' if big else '') + '}' + br(x))
    if e.get('label'):
        a += line(3, .05, min(2.2, D), 'K', f"{{\\an7\\pos(34,125)\\fs70\\fscx130\\fscy130\\t(0,110,\\fscx100\\fscy100)}}{e['label']}")
    dt = solo_death(e); vf, z, cx, cy, sx = '', '1', '960', '540', '0'; spot = CLIPS[k].get('spot'); hold = freeze = 0
    if dt is not None:
        t0 = round(m(dt) * 30) / 30; left = min([b for a_, b in cuts if a_ <= dt <= b][0] - dt, HOLD); hold = int(left * 30) / 30 if left > .2 else 0
        if hold:   # 絵だけを止める（音はそのまま進む）
            f0 = round(t0 * 30); vf += f"[p0];@STILL@trim=end_frame=1,scale=1920:1080,setsar=1,loop=-1:1,setpts=N/30/TB+{f0}/30/TB[p2];[p0][p2]overlay=enable='between(n,{f0},{f0 + round(hold * 30) - 1})'"
        sounds += [(t0, '和太鼓でドン', -8, 1.6), (t0 + .35, 'チーン1', -15, 3.2)]
        amp = f'max(0,1-(on/30-{t0:.3f})/0.45)*gte(on/30,{t0:.3f})'; z += f'+0.07*{amp}'; sx = f'26*{amp}*sin(on*2.6)'
        if spot and hold:
            z += f"+{CLOSE['solo'] - 1:.2f}*gte(on/30,{t0 - .001:.3f})*lt(on/30,{t0 + hold - .01:.3f})"
            on = f'between(on/30,{t0:.3f},{t0 + hold:.3f})'; cx, cy = f'if({on},{spot[0]},{cx})', f'if({on},{spot[1]},{cy})'
            freeze = t0 + hold
            sx0, sy0 = place(spot[0], spot[1], 1920, 1080, CLOSE['solo'])
            rad = int(CLIPS[k].get('ring', 88) * 1.48); a += ring(t0, t0 + hold - .02, sx0, sy0, rad) + line(4, t0, t0 + hold - .02, 'O', f"{{\\pos({clamp(sx0, 330, 1590):.0f},{sy0 - rad - 110 if sy0 > 420 else sy0 + rad + 110:.0f})\\fs{geki_fs(190)}\\fscx190\\fscy190\\t(0,110,\\fscx100\\fscy100){shake(400, -8)}}}{geki(CLIPS[k].get('miss', 'ミス！'))}")
            if CLIPS[k].get('cause'):   # 下に黒いぼかしを敷く（配信画面の文字と重なっても読めるように）
                at = f"\\pos({clamp(sx0, 330, 1590):.0f},{sy0 + rad + 60 if sy0 > 420 else sy0 + rad + 250:.0f})\\fs90"
                a += line(3, t0 + .12, t0 + hold - .02, 'K', f"{{{at}\\1a&HFF&\\3c&H000000&\\3a&H20&\\bord34\\blur10}}{CLIPS[k]['cause']}")
                a += line(4, t0 + .12, t0 + hold - .02, 'K', f"{{{at}\\bord11\\fscx140\\fscy140\\t(0,110,\\fscx100\\fscy100)}}{CLIPS[k]['cause']}")
    after_hold = lambda q: freeze if freeze and t0 <= q < freeze else q   # 寄りや揺れは、止め絵が終わってから
    x, y, w = CLIPS[k]['face']; fx, fy = x + w / 2, y + w * .42; sy = sx + '*0.6'; after = ''; up = min(y + w * .58, y + 467 - w * .5)   # 頭の上が切れない高さ
    for q, h in enumerate(e.get('shouts', [])):   # 大声の演出
        q0, q1 = after_hold(m(h['from'])), m(h['to']); on = f'between(on/30,{q0:.3f},{q1:.3f})'; amp = f'{on}*max(0.35,1-(on/30-{q0:.3f})/0.8)'
        z += f'+0.1*{on}'; sx += f'+34*{amp}*sin(on*2.7)'; sy += f'+26*{amp}*sin(on*3.9)'; a += rays(q0, q1, '48', n * 7 + q)
        after += f",chromashift=cbh=16:crh=-16:enable='between(t,{q0:.3f},{min(q1, q0 + .35):.3f})'"
        if h['kind'] == 'face':
            z += f'+1.0*{on}*min(1,(on/30-{q0:.3f})/0.08+0.2)'; cx, cy = f'if({on},{fx},{cx})', f'if({on},{up},{cy})'
        if h['kind'] == 'red': after += f",drawbox=color=0xff1010@0.2:t=fill:enable='between(t,{q0:.3f},{q0 + .2:.3f})'"   # 光るのは 1 回だけ（くり返し点滅させない）
        sounds.append((q0, '和太鼓でドドン' if h['kind'] == 'face' else '和太鼓でカカッ', -15, 1.2))
    ass = f'{out}.ass'; open(ass, 'w').write(a)
    edges = [0]
    for c0, c1 in cuts: edges.append(edges[-1] + c1 - c0)
    zooms = []
    near = sorted([(after_hold(m(x['from'])), m(x['to'])) for x in e.get('shouts', []) if x['kind'] == 'face'] + [(after_hold(m(x)), m(y_)) for x, y_ in e['zooms']])
    for (_, b), (c1, _) in zip(near, near[1:]):   # 寄りと寄りの間が短いときは、戻さずにつなぐ
        if 0 < c1 - b < .5: z += f'+0.8*between(on/30,{b:.3f},{c1:.3f})'; cx, cy = f'if(between(on/30,{b:.3f},{c1:.3f}),{fx},{cx})', f'if(between(on/30,{b:.3f},{c1:.3f}),{fy},{cy})'
    for p0, p1 in e['zooms']:
        q0, q1 = m(p0), m(p1); first = [b for b in edges if 0 <= q0 - b < .25]; last = [b for b in edges if 0 <= b - q1 < .25]
        q0, q1 = after_hold((first or [q0])[0]), (last or [q1])[0]; first = first or q0 == freeze; zooms.append((q0, q1, bool(last)))
        z += f"+0.8*between(on/30,{q0 - .001:.3f},{q1 - .001:.3f})" + ('' if first else f'*min(1,(on/30-{q0:.3f})/0.13)') + ('' if last else f'*min(1,({q1:.3f}-on/30)/0.13)')
        cx = f'if(between(on/30,{q0:.3f},{q1:.3f}),{fx},{cx})'; cy = f'if(between(on/30,{q0:.3f},{q1:.3f}),{fy},{cy})'; sounds.append((q0, 'ニュッ1', -16, .3))
    rep, wins = e.get('replay', k if dt is not None else ''), []
    if rep and CLIPS[rep].get('death') is not None:   # 顔に寄っている間、空いた側でやられた所をくり返す
        rc = CLIPS[rep]; G = rc['game']; rs = rc.get('spot', (G[0] + G[2] / 2, G[1] + G[3] / 2)); cw, ch = int(G[2] * .72) // 2 * 2, int(G[3] * .72) // 2 * 2
        rx, ry = int(clamp(rs[0] - cw / 2, G[0], G[0] + G[2] - cw)), int(clamp(rs[1] - ch / 2, G[1], G[1] + G[3] - ch)); bw, bh = 690, int(690 * ch / cw) // 2 * 2
        bx, by = (1200, 150) if fx < 960 else (30, 150); rcol = P['colors'][rc['who']]
        faces = [(m(h['from']), m(h['to'])) for h in e.get('shouts', []) if h['kind'] == 'face']
        for q0, q1, cut in zooms:
            q0, q1 = q0 + .12, q1 - .04 if cut else q1 - .13
            for h0, h1 in faces:   # 叫びの寄りの間は出さない
                if h0 < q0 + .8 and h1 > q0: q0 = h1
            if q1 - q0 < .8 or (dt is not None and rep == k and q0 < t0 + hold): continue
            wins.append((q0, q1))   # 1 回流して、やられた所で止めておく
            if q0 + 1.4 < q1: a += ring(q0 + 1.43, q1, bx + (rs[0] - rx) * bw / cw, by + (rs[1] - ry) * bh / ch, 74)
            tag = e.get('replayLabel', 'さっきのミス' if rep == k else 'あの時のミス')
            if tag: a += line(3, q0, q1, 'N', f"{{\\an8\\pos({bx + bw // 2},{by + bh + 22})\\fs44\\3c&H{rcol}&}}{tag}")
        open(ass, 'w').write(a)
    vf += f",zoompan=d=1:fps=30:s=1920x1080:z='min(2.1,{z})':x='{cx}-iw/zoom/2+{sx}':y='{cy}-ih/zoom/2+{sy}'" + after
    if dt is not None:
        vf += f",drawbox=color=white@0.5:t=fill:enable='between(t,{t0:.3f},{t0 + .066:.3f})'"
    g = ''.join(f'[0:v]trim={x}:{y},setpts=PTS-STARTPTS[v{j}];[0:a]atrim={x}:{y},asetpts=PTS-STARTPTS,afade=in:d=0.06,afade=out:st={y - x - .1:.3f}:d=0.1[a{j}];' for j, (x, y) in enumerate(cuts))
    pic = f"[v]fps=30,scale=1920:1080,setsar=1{vf}[p]"; now = 'p'
    if spot and hold: pic += ';' + lens('p', 'pl', sx0, sy0, rad, 1920, 1080, f'between(t,{t0:.3f},{t0 + hold - .01:.3f})'); now = 'pl'
    extra = ['-ss', f'{dt - .017:.3f}', '-t', '0.2', '-i', f'{HD}/{k}.mp4'] if hold else []; pic = pic.replace('@STILL@', f'[{1 + len(sounds)}:v]')
    for q, (q0, q1) in enumerate(wins):
        extra += ['-ss', f"{CLIPS[rep]['death'] - 1.417:.3f}", '-t', '1.5', '-i', f'{HD}/{rep}.mp4']
        pic += (f";[{1 + len(sounds) + q + bool(hold)}:v]fps=30,crop={cw}:{ch}:{rx}:{ry},scale={bw}:{bh}:flags=lanczos,setsar=1,trim=end_frame=43,tpad=stop_mode=clone:stop_duration=40,setpts=N/30/TB+{q0:.3f}/TB,pad={bw + 16}:{bh + 16}:8:8:color=0x{rcol[4:6]}{rcol[2:4]}{rcol[0:2]}[w{q}]"
                f";[{now}]drawbox=x={1170 if bx > 960 else 0}:w=750:h=1080:color=0x101018@0.82:t=fill:enable='between(t,{q0:.3f},{q1:.3f})'[y{q}];[y{q}][w{q}]overlay={bx - 8}:{by - 8}:enable='between(t,{q0:.3f},{q1:.3f})'[k{q}]"); now = f'k{q}'
    fc = (g + ''.join(f'[v{q}][a{q}]' for q in range(len(cuts))) + f"concat=n={len(cuts)}:v=1:a=1[v][a0];{pic};[{now}]{BT709},ass={ass}:fontsdir={FONTS}[vo];"
          f"[a0]aresample=48000,aformat=channel_layouts=stereo,volume={gain(k, tuple(map(tuple, cuts))):.1f}dB[a]")
    if not sounds:
        fc += ';[a]anull[ao]'; i2, se = [], ''
    else:
        i2, se = mix_se(sounds, 1, 'a')
    return ff(['-i', f'{HD}/{k}.mp4'] + i2 + extra + ['-filter_complex', fc + se, '-map', '[vo]', '-map', '[ao]', '-t', f'{D:.3f}'] + VENC + [out])


KINDS = dict(trio=trio, card=card, hours=hours, solo=solo)


def plain(v):
    """画面から保存すると 18.0 が 18 になる。同じ値なら描き直さないよう、書き方をそろえる"""
    if isinstance(v, dict): return {k: plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [plain(x) for x in v]
    return int(v) if isinstance(v, float) and v.is_integer() else v


def scene_file(n):
    e = SCENES[n]
    used = [p['clip'] for p in e['panes']] if e['type'] == 'trio' else ([e['clip']] + ([e['replay']] if e.get('replay') else [])) if e['type'] == 'solo' else []
    key = [VERSION, e, {k: CLIPS[k] for k in used}, [next_clip(n), [q for q, x in enumerate(SCENES) if x['type'] == 'card' and not x.get('title')], n] if e['type'] == 'card' else 0, P['colors']]
    return f"{W}/s-{hashlib.md5(json.dumps(plain(key), ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]}.mp4"


def render(n):
    out = scene_file(n)
    if not os.path.exists(out):
        tmp = out.replace('/s-', '/t-')
        if not KINDS[SCENES[n]['type']](n, SCENES[n], tmp):
            return None
        os.replace(tmp, out)
        print(f'場面 {n + 1} を描いた', flush=True)
    return out


def video_length(file):
    return float(sp.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=duration', '-of', 'csv=p=0', file], capture_output=True, text=True).stdout)


def bgm_events(files):
    t, ev, starts = 0, [], []
    for e, f in zip(SCENES, files):
        D, b = video_length(f), e['bgm']; starts.append(round(t, 2))
        if e['type'] in ('card', 'hours'):
            ev.append((t + title.HIT.get(e.get('look'), 0), t + D, b, 'fast', 'card', .6 if e['type'] == 'hours' else .05))
        elif e['type'] == 'trio':
            if e.get('ending'): ev.append((t, t + D, b, 'slow', 'slow', .4))
            else: ev.append((t, t + trio_len(e) - e['tail'], b, 'fast', 'fast', .03))
        else:
            m, dt = mapper(e['cuts']), solo_death(e)
            if dt is not None:
                ev.append((t, t + m(dt), b, 'fast', 'fast', .03))
                if D - m(dt) - 1.35 > 2: ev.append((t + m(dt) + 1.35, t + D, b, 'slow', 'slow', .25))
            else: ev.append((t, t + D, b, e.get('mood', 'slow'), 'slow', .25))
        t += D
    return [x for x in ev if x[1] - x[0] > .1], starts, t


@lru_cache(None)
def bgm_info(name):
    x = probe(['-i', BGM + name, '-af', 'ebur128']); h = re.search(r'Duration: (\d+):(\d+):([\d.]+)', x)
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', x)[-1]), int(h[2]) * 60 + float(h[3])


def join(files):
    open(f'{W}/list', 'w').write(''.join(f"file '{os.path.basename(f)}'\n" for f in files))
    if not ff(['-f', 'concat', '-safe', '0', '-i', f'{W}/list', '-c', 'copy', f'{W}/nobgm.mp4']): return False
    ev, starts, total = bgm_events(files); pos, inp, g = {}, [], ''
    for q, (a, b, c, mood, kind, fade) in enumerate(ev):
        f = P['bgm'][c][mood]; L = b - a; level, tot = bgm_info(f); p = pos.get(f, 0); p = 0 if p + L > tot - 1 else p; pos[f] = p + L
        inp += ['-ss', f'{p:.3f}', '-t', f'{L:.3f}', '-i', BGM + f]
        g += f'[{q + 1}:a]aresample=48000,aformat=channel_layouts=stereo,afade=in:d=0.08,afade=out:st={max(0, L - fade):.3f}:d={fade},volume={BGM_LUFS[kind] - level:.1f}dB,adelay={int(a * 1000)}:all=1[b{q}];'
    g += '[0:a]' + ''.join(f'[b{q}]' for q in range(len(ev))) + f'amix=inputs={len(ev) + 1}:duration=first:normalize=0,alimiter=limit=0.84:level=false[ao]'
    out = f"{ROOT}/{P['output']}"; os.makedirs(os.path.dirname(out), exist_ok=True); tmp = f'{W}/out.mp4'
    if not ff(['-i', f'{W}/nobgm.mp4'] + inp + ['-filter_complex', g, '-map', '0:v', '-map', '[ao]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp]): return False
    os.replace(tmp, out)
    json.dump({'files': [os.path.basename(f) for f in files], 'starts': starts, 'total': round(total, 2)}, open(f'{W}/index.json', 'w'))
    print(f"{P['output']} を書き出した（{total:.1f} 秒）")
    for s, e in zip(starts, SCENES):
        if e['type'] in ('card', 'hours'): print(f"  {int(s) // 60}:{int(s) % 60:02d} {br(e['top'])} {br(e['main'])}")
    return True


def prepare():
    for e in SCENES:
        if e.get('look') and not title.images(sys.modules[__name__], e): return False
    d = f"{ROOT}/{P['work']}/proxy"; os.makedirs(d, exist_ok=True)

    def one(k):
        src, dst = f'{HD}/{k}.mp4', f'{d}/{k}.mp4'
        if os.path.exists(dst) and os.path.exists(f'{d}/{k}.json') and os.path.getmtime(dst) >= os.path.getmtime(src): return True
        if not ff(['-i', src, '-vf', 'scale=960:540', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', dst + '.tmp.mp4']): return False
        pcm = sp.run(['ffmpeg', '-v', 'error', '-i', src, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], capture_output=True).stdout
        v = memoryview(pcm[:len(pcm) // 2 * 2]).cast('h'); step = 160   # 0.02 秒ごと
        json.dump({'duration': len(v) / 8000, 'peaks': [max(map(abs, v[i:i + step])) * 100 // 32768 for i in range(0, len(v), step)]}, open(f'{d}/{k}.json', 'w'))
        os.replace(dst + '.tmp.mp4', dst); print(f'{k} の軽い映像を作った', flush=True); return True
    with ThreadPoolExecutor(4) as ex: return all(ex.map(one, CLIPS))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('name'); ap.add_argument('--scene'); ap.add_argument('--keys', action='store_true'); ap.add_argument('--prepare', action='store_true')
    o = ap.parse_args()
    if not re.fullmatch(r'[\w-]+', o.name): sys.exit('名前が不正です')
    load(o.name)
    if o.keys:
        files = [scene_file(n) for n in range(len(SCENES))]
        try: last = json.load(open(f'{W}/index.json'))
        except (OSError, ValueError): last = {}
        if not isinstance(last, dict): last = {}
        print(json.dumps({'scenes': [{'file': os.path.basename(f), 'ready': os.path.exists(f), 'duration': round(duration(e), 3)} for f, e in zip(files, SCENES)], 'fresh': last.get('files') == [os.path.basename(f) for f in files], 'starts': last.get('starts', []), 'total': last.get('total')}))
    elif o.prepare:
        sys.exit(0 if prepare() else 1)
    else:
        pick = [int(x) for x in o.scene.split(',')] if o.scene else range(len(SCENES))
        with ThreadPoolExecutor(5) as ex: files = list(ex.map(render, pick))
        if None in files: sys.exit('描けなかった場面があります')
        if not o.scene and not join(files): sys.exit('つなげませんでした')
