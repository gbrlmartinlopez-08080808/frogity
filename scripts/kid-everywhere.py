# The wishing kid becomes Frogity's own mark: the default launcher icon, the splash screens, the welcome mark, the notification
# icons and the picture on "ready" notifications. (The gradient frog stays as the icon a full week of reading can unlock.)
#   python3 scripts/kid-everywhere.py
import glob, shutil
import numpy as np
from PIL import Image

R = 'android/app/src/main/res'
src = np.asarray(Image.open('public/icon-kid-512.png').convert('L')).astype(float)
paper = np.median(src[:20, :20])
ink = np.clip((paper - src) * 255 / max(1, paper - 30), 0, 255).astype(np.uint8)
alpha = Image.fromarray(ink)
alpha = alpha.crop(alpha.getbbox())

def kid(h, colour):
    w = max(1, round(alpha.width * h / alpha.height))
    a = alpha.resize((w, h), Image.LANCZOS)
    out = Image.new('RGBA', (w, h), colour + (255,))
    out.putalpha(a)
    return out

# 1. the default launcher icon is the kid on paper (the same pictures the "kid" icon already had)
for d in ('mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'):
    b = f'{R}/mipmap-{d}'
    shutil.copy(f'{b}/ic_launcher_k.png', f'{b}/ic_launcher.png')
    shutil.copy(f'{b}/ic_launcher_k_round.png', f'{b}/ic_launcher_round.png')
    shutil.copy(f'{b}/ic_launcher_k_foreground.png', f'{b}/ic_launcher_foreground.png')

# 2. splash screens: the frog's place and height, now the kid
for f in glob.glob(f'{R}/drawable*/splash.png'):
    im = Image.open(f).convert('RGB')
    a = np.asarray(im.convert('L')).astype(int)
    bg = a[0, 0]
    ys, xs = np.where(np.abs(a - bg) > 60)
    cx, cy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
    h = int((ys.max() - ys.min()) * 1.05)
    night = bg < 128
    out = Image.new('RGBA', im.size, im.getpixel((0, 0)) + (255,))
    k = kid(h, (240, 238, 230) if night else (20, 20, 19))
    out.alpha_composite(k, (round(cx - k.width / 2), round(cy - h / 2)))
    out.convert('RGB').save(f)

# 3. the welcome mark (black kid on nothing, as tall as the canvas)
m = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
k = kid(500, (20, 20, 19))
m.alpha_composite(k, ((512 - k.width) // 2, 6))
m.save('public/mark.png')

# 4. status-bar notification icons: a white silhouette
for d, s in {'mdpi': 24, 'hdpi': 36, 'xhdpi': 48, 'xxhdpi': 72, 'xxxhdpi': 96}.items():
    n = Image.new('RGBA', (s, s), (255, 255, 255, 0))
    k = kid(round(s * 0.92), (255, 255, 255))
    n.alpha_composite(k, ((s - k.width) // 2, (s - k.height) // 2))
    n.save(f'{R}/drawable-{d}/ic_stat_frogity.png')

# 5. the picture on a "ready" notification (the gradient one stays the frog, for the gradient icon)
shutil.copy(f'{R}/mipmap-xxxhdpi/ic_launcher_k.png', f'{R}/drawable-nodpi/frog_logo.png')
print('done')
