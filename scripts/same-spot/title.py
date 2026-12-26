"""題名の場面。設定の場面に look（cutin: 3 人の顔が飛び込んで金の題名が落ちる / brush: 白黒の顔に赤い筆の線、題名が 3 拍で出る）と faces（左から 3 人）を書くと、普通の仕切りの代わりにこれで描く。

faces: {"who", "face"（透過 PNG）, "head"（画像の中の顔の中心）, "scale"}。文字は top・main・sub（ゲーム名）。動きの時刻は client.js の paintTitle と同じにする。
"""
import math, random

HIT = {'cutin': 1.45, 'brush': 1.65}   # 題名が決まる時刻。曲もここから入る
PANELS = (-60, 592, 1245)   # cutin の 3 枚の左端（幅 780・高さ 1160・傾き 140）
GOLD = ((0, 'FFFBD0'), (.12, 'FFFBD0'), (.42, 'FFE45A'), (.6, 'FFB400'), (.88, 'FFF09A'), (1, 'FFF09A'))
STARS = ((180, 640, 96, 0), (1720, 640, 116, .15), (1790, 830, 66, .3), (70, 970, 56, .4))
CLEAN = "format=rgba,lutrgb=a='clip((val-120)*2.2,0,255)'"   # 切り抜きに薄く残った背景を消す


def clean(f):   # erase: [上, 下, 左端からの幅, 上ほど広げる割合]。左上に残った背景を消す
    if not f.get('erase'): return CLEAN
    y0, y1, w, k = f['erase']
    return CLEAN + f",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(1-between(Y,{y0},{y1})*lt(X,{w}+({y1}-Y)*{k}))'"


def images(B, e):
    """顔の絵を作る（調整ページの仮の見た目でも使う）。{W}/title-*.png"""
    for i, f in enumerate(e['faces']):
        b, g, r = (B.P['colors'][f['who']][k:k + 2] for k in (0, 2, 4)); hx, hy = f['head']; s = f['scale']
        # cutin: 本人の色の斜めの帯に顔
        x, y = [308, 393, 393][i] - hx * s, 350 - hy * s
        ok = B.ff(['-f', 'lavfi', '-i', f'color=0x{r}{g}{b}:s=780x1160,format=rgba', '-i', f"{B.ROOT}/{f['face']}", '-filter_complex',
                   "[0]geq=" + ':'.join(f"{c}='clip({c}(X,Y)+34*lt(mod(X+0.18*Y,60),21)+90*max(0,1-hypot(X-390,Y-400)/430),0,255)'" for c in 'rgb') + f":a=255[b];[1]{clean(f)},scale=iw*{s}:-1:flags=lanczos[f];[b][f]overlay={x:.0f}:{y:.0f}:format=auto,format=rgba,"
                   + 'geq=' + ':'.join(f"{c}='{c}(X,Y)*(1-0.93*clip((Y-600)/230,0,1))'" for c in 'rgb') + ":a='255*clip(X-" + ('0' if i == 0 else '140*(1-Y/1160)') + ",0,1)*clip(" + ('780' if i == 2 else '780-140*Y/1160') + "-X,0,1)'", '-frames:v', '1', f'{B.W}/title-p{i}.png'])
        if not ok: return False
    g = 'color=0x0A0808:s=1920x1080,format=rgba[c0];'
    for i, f in enumerate(e['faces']):
        s = f['scale'] * .95; x, y = [237, 960, 1600][i] - f['head'][0] * s, 285 - f['head'][1] * s
        g += f"[{i}]{clean(f)},scale=iw*{s:.4f}:-1:flags=lanczos[f{i}];[c{i}][f{i}]overlay={x:.0f}:{y:.0f}:format=auto:eof_action=repeat[c{i + 1}];"
    g += "[c3]geq=" + ':'.join(f"{c}='(10+(0.299*r(X,Y)+0.587*g(X,Y)+0.114*b(X,Y))*0.62)*(1-clip((Y-560)/280,0,1))+9*clip((Y-560)/280,0,1)'" for c in 'rgb') + ':a=255[o]'
    return B.ff([v for f in e['faces'] for v in ('-i', f"{B.ROOT}/{f['face']}")] + ['-filter_complex', g, '-map', '[o]', '-frames:v', '1', f'{B.W}/title-mono.png'])


def bgr(h): return h[4:6] + h[2:4] + h[0:2]


def gold(p):
    for (a, c), (b, d) in zip(GOLD, GOLD[1:]):
        if p <= b:
            k = (p - a) / (b - a or 1); return bgr(''.join(f'{round(int(c[i:i + 2], 16) * (1 - k) + int(d[i:i + 2], 16) * k):02X}' for i in (0, 2, 4)))
    return bgr(GOLD[-1][1])


def ems(look, text, units): return min(270 if look == 'cutin' else 300, int((1500 if look == 'cutin' else 1780) / units(text)))


def star(B, a, b, x, y, s):
    q = f'm {s} 0 l {s * 1.14:.0f} {s * .86:.0f} {s * 2} {s} {s * 1.14:.0f} {s * 1.14:.0f} {s} {s * 2} {s * .86:.0f} {s * 1.14:.0f} 0 {s} {s * .86:.0f} {s * .86:.0f}'
    return B.line(20, a, b, 'S', f'{{\\an5\\pos({x},{y})\\1c&HFFFFFF&\\3c&H4AD8FF&\\bord3\\blur4\\shad0\\fscx0\\fscy0\\t(0,160,\\fscx60\\fscy60)\\t(160,420,\\fscx35\\fscy35)\\t(420,800,\\fscx55\\fscy55)\\t(800,1500,\\fscx38\\fscy38)\\p1}}{q}')


def cutin(B, e, D):
    T = HIT['cutin']; em = ems('cutin', e['main'], B.units); fs = round(em * 1.1445); text = B.geki(e['main']); x, y = 960 + (.24 * em if e['main'].endswith('。') else 0), 872
    pop = '\\fscx240\\fscy240\\t(0,130,\\fscx100\\fscy100)'; base = f'\\an5\\pos({x:.0f},%s)\\frz2\\fsp{-round(em * .078)}\\fs{fs}\\shad0{pop}'
    a = B.HEAD
    for i, f in enumerate(e['faces']):
        a += B.line(6, .1 + .3 * i + .14, D, 'N', f"{{\\an5\\pos({[290, 948, 1590][i]},552)\\fs46\\3c&H{B.P['colors'][f['who']]}&}}{f['who']}")
    if e['sub']: a += B.line(6, T + .5, D, 'N', f"{{\\an3\\pos(1884,1044)\\fs44\\3c&H1C0D12&\\fad(120,0)}}{B.br(e['sub'])}")
    a += B.line(6, T - .35, D, 'K', f"{{\\pos(960,655)\\fs108\\bord13\\1c&HFFFFFF&\\fad(100,0)}}{B.br(e['top'])}")
    for dy in range(15, 0, -3):
        a += B.line(7, T, D, 'T', f"{{{base % (y + dy)}\\1c&H003A7A&\\3c&HFFFFFF&\\bord25}}{text}") if dy == 15 else ''
        a += B.line(8, T, D, 'T', f"{{{base % (y + dy)}\\1c&H003A7A&\\3c&H003A7A&\\bord18}}{text}")
    a += B.line(9, T, D, 'T', f"{{{base % y}\\3c&HFFFFFF&\\bord23}}{text}") + B.line(10, T, D, 'T', f"{{{base % y}\\3c&H00125A&\\bord18}}{text}")
    n = 27; k = math.tan(math.radians(2))
    for q in range(n):   # 金: 文字と同じ傾きの帯で塗り分ける
        y0 = y + (q / n - .5) * em * 1.05; y1 = y + ((q + 1) / n - .5) * em * 1.05
        if q == 0: y0 -= 400
        if q == n - 1: y1 += 400
        pts = [(0, y0 + 960 * k), (1920, y0 - 960 * k), (1920, y1 - 960 * k), (0, y1 + 960 * k)]
        a += B.line(11, T, D, 'T', f"{{{base % y}\\clip(m {pts[0][0]} {pts[0][1]:.0f} l {' '.join(f'{u} {v:.0f}' for u, v in pts[1:])})\\1c&H{gold((q + .5) / n)}&\\bord0}}{text}")
    for q in range(14):   # 光が左から右へ走る
        u = 200 + q * 120
        a += B.line(12, T + .75 + q / 30, T + .75 + (q + 1) / 30, 'T', f"{{\\an5\\pos({x:.0f},{y})\\frz2\\fsp{-round(em * .078)}\\fs{fs}\\shad0\\bord0\\1c&HFFFFFF&\\clip(m {u + 70} 640 l {u + 170} 640 {u + 100} 1080 {u} 1080)}}{text}")
    for sx, sy, s, d in STARS: a += star(B, T + .25 + d, D, sx, sy, s)
    return a + B.rays(T, T + .45, '60', 5)


def stroke():   # 筆の線。左の太い入りから、かすれて右へ抜ける
    rnd = random.Random(4); top, low = [], []
    for i in range(49):
        u = i / 48; w = 150 * (1 - .22 * u) * (.55 + .45 * min(1, u * 9)); x = -90 + 2100 * u; mid = 770 - 183 * (u - .5)
        top.append((x, mid - w + rnd.uniform(-9, 9) - 10 * math.sin(u * 7))); low.append((x, mid + w + rnd.uniform(-9, 9) + 8 * math.sin(u * 5)))
    p = top + low[::-1]
    return f'm {p[0][0]:.0f} {p[0][1]:.0f} l ' + ' '.join(f'{x:.0f} {y:.0f}' for x, y in p[1:])


def dry():   # 筆のかすれ。右へ行くほど増える細いすき間
    rnd, q = random.Random(9), ''
    for _ in range(46):
        a = rnd.uniform(.3, .98); b = min(1.04, a + rnd.uniform(.06, .3)); v = rnd.uniform(-.95, .95); h = rnd.uniform(1.5, 5) * (1 + (abs(v) > .7))
        pt = lambda u: (-90 + 2100 * u, 770 - 183 * (u - .5) + v * 150 * (1 - .22 * u))
        (x0, y0), (x1, y1) = pt(a), pt(b); xm, ym = (x0 + x1) / 2, (y0 + y1) / 2
        q += f'm {x0:.0f} {y0:.0f} l {xm:.0f} {ym - h:.0f} {x1:.0f} {y1:.0f} {xm:.0f} {ym + h:.0f} '
    return q


def thirds(text):
    n = len(text); cut = [0, round(n / 3), round(n * 2 / 3), n]; return [text[a:b] for a, b in zip(cut, cut[1:])]


def brush(B, e, D):
    T = HIT['brush']; em = ems('brush', e['main'], B.units); text = B.geki(e['main']).replace('\\N', ''); a = B.HEAD
    a += B.line(0, 0, T, 'S', '{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H080808&\\1a&H48&\\fad(0,60)\\p1}m 0 0 l 1920 0 1920 1080 0 1080')
    a += B.line(2, .35, D, 'S', f"{{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H1C10C4&\\clip(0,0,0,1080)\\t(0,200,\\clip(0,0,1920,1080))\\p1}}{stroke()}")
    a += B.line(3, .35, D, 'S', f"{{\\an7\\pos(0,0)\\bord0\\shad0\\1c&H08080A&\\clip(0,0,0,1080)\\t(0,200,\\clip(0,0,1920,1080))\\p1}}{dry()}")
    a += B.line(4, .75, D, 'T', f"{{\\an5\\pos(450,560)\\frz5\\fs{round(130 * 1.1445)}\\3c&H08080A&\\bord13\\shad0\\fscx170\\fscy170\\t(0,110,\\fscx100\\fscy100)}}{B.geki(e['top'])}")
    parts = thirds(text)
    for q, at in enumerate((T - .6, T - .3, T)):   # 3 拍で出す。まだの字は透明にして、位置を変えない
        end = (T - .3, T, D)[q]; last = q == 2
        # 新しい字だけを大きく出し、出ている字は動かさない
        shown = ''.join(f"{{\\alpha&H{'00' if i < q else 'FF'}&}}{p}" for i, p in enumerate(parts)); new = ''.join(f"{{\\alpha&H{'00' if i == q else 'FF'}&}}{p}" for i, p in enumerate(parts))
        base = f'\\an5\\pos(960,775)\\frz5\\fs{round(em * 1.1445)}\\3c&H08080A&\\bord18\\shad0'
        if q: a += B.line(5, at, end, 'T', f'{{{base}}}{shown}')
        a += B.line(6, at, end, 'T', f"{{{base}\\fscx{150 if last else 125}\\fscy{150 if last else 125}\\t(0,110,\\fscx100\\fscy100)}}{new}")
    if e['sub']: a += B.line(6, T + .65, D, 'K', f"{{\\pos(960,1010)\\fs62\\1c&HFFFFFF&\\fsp6\\fad(150,0)}}{B.br(e['sub'])}")
    return a + B.rays(T, T + .5, '60', 3)


def render(B, e, out):
    look, D = e['look'], e['duration']; T = HIT[look]
    if not images(B, e): return False
    ass = f'{out}.ass'; open(ass, 'w').write((cutin if look == 'cutin' else brush)(B, e, D))
    shake = f"if(between(t,{T},{T + .4}),%d*(1-(t-{T})/0.4)*sin(t*%d),0)"
    if look == 'cutin':
        inp = [v for i in range(3) for v in ('-loop', '1', '-framerate', '30', '-t', str(D), '-i', f'{B.W}/title-p{i}.png')]
        g = f'color=0x0B0714:s=1920x1080:r=30:d={D},format=yuv444p[c0];'
        for i in range(3):   # 上・下・上から飛び込む
            t0 = .1 + .3 * i
            g += f"[c{i}][{i}]overlay=x='{PANELS[i]}+{shake % (16, 90)}':y='-40+{(-1, 1, -1)[i] * 1200}*pow(max(0,1-(t-{t0:.2f})/0.14),2)+{shake % (22, 70)}':enable='gte(t,{t0:.2f})'[c{i + 1}];"
        g += (f"color=0x0B0714:s=1920x1080:r=30:d={D},format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip((Y-500)/190,0,0.9)',fade=in:st={T - .45:.2f}:d=0.12:alpha=1[dk];[c3][dk]overlay=enable='gte(t,{T - .45:.2f})'[c4];"
              + f"[c4]drawbox=color=white@0.45:t=fill:enable='between(t,{T:.3f},{T + .05:.3f})'")   # 光は 1 回だけ（続けて光らせない）
        sounds, first = [(.12, '和太鼓でドン', -11, 1.2), (.42, '和太鼓でドン', -11, 1.2), (.72, '和太鼓でドン', -10, 1.2), (T, '和太鼓でドドン', -8, 2), (T + .8, 'チリン', -18, 1.5)], 3
    else:
        inp = ['-loop', '1', '-framerate', '30', '-t', str(D), '-i', f'{B.W}/title-mono.png']
        g = f"[0]scale=1960:1102,crop=1920:1080:x='20+{shake % (18, 90)}':y='10+{shake % (10, 70)}',fade=in:d=0.12,drawbox=color=white@0.5:t=fill:enable='between(t,{T},{T + .05})'"
        sounds, first = [(.35, '拍子木1', -13, 1), (.75, '和太鼓でカカッ', -14, 1), (T - .6, '和太鼓でドン', -11, 1), (T - .3, '和太鼓でドン', -10, 1), (T, '和太鼓でドドン', -7, 2)], 1
    si, sg = B.mix_se(sounds, first + 1, first)
    return B.ff(inp + ['-f', 'lavfi', '-t', str(D), '-i', 'anullsrc=r=48000:cl=stereo'] + si + ['-filter_complex', f'{g},setsar=1,trim=duration={D},{B.BT709},ass={ass}:fontsdir={B.FONTS}[v]{sg}', '-map', '[v]', '-map', '[ao]', '-t', str(D)] + B.VENC + [out])
