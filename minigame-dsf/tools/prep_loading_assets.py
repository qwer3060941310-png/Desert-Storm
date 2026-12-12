# Prepare the first-launch loading screen assets.
#
# The artwork lives in a design folder (背景图 / 进度 / 进度槽 / 进度百分比).
# The background is a 2048x1152 photo: as a PNG it is 2.8MB, which does not
# fit into the WeChat main package (4MB limit), so it is stored as a JPEG.
# The slot is a flattened RGB image whose surroundings are white - that white
# is keyed out so the bar can be drawn over the artwork.
#
# Usage: python tools/prep_loading_assets.py [--src <design folder>]
import argparse
import os

from PIL import Image

# The design folder of the loading artwork.
DEFAULT_SRC = os.path.join(os.path.expanduser('~'), 'Downloads', '首页加载进度')

WHITE_KEY = 236      # pixels with min(r,g,b) >= this are background
WHITE_FADE = 20      # soft edge of the keying

BAR_BODY_END = 620   # 进度.png: the golden body ends and the glow cap starts
BAR_CAP_START = 620
BAR_CAP_END = 676


def key_white(im):
    """Turn the white surroundings of the slot into transparency."""
    im = im.convert('RGBA')
    px = im.load()
    w, h = im.size
    out = Image.new('RGBA', (w, h))
    dst = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            m = min(r, g, b)
            if m >= WHITE_KEY:
                a = 0
            elif m > WHITE_KEY - WHITE_FADE:
                a = int((WHITE_KEY - m) * 255 / WHITE_FADE)
            else:
                a = 255
            dst[x, y] = (r, g, b, a)
    return out


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser()
    parser.add_argument('--src', default=DEFAULT_SRC)
    parser.add_argument('--dst', default=os.path.join(
        os.path.dirname(here), 'assets', 'loading'))
    args = parser.parse_args()

    src = args.src
    dst = args.dst
    if not os.path.isdir(src):
        raise SystemExit('source folder not found: ' + src)
    os.makedirs(dst, exist_ok=True)

    # The artwork: 2048x1152 photo -> JPEG keeps the main package small.
    bg = Image.open(os.path.join(src, '背景图.png')).convert('RGB')
    bg_path = os.path.join(dst, 'bg.jpg')
    bg.save(bg_path, 'JPEG', quality=88, optimize=True)
    print('bg.jpg        %dx%d  %d bytes' % (bg.width, bg.height, os.path.getsize(bg_path)))

    # The empty slot: white -> transparent.
    slot = key_white(Image.open(os.path.join(src, '进度槽.png')))
    slot_path = os.path.join(dst, 'bar_slot.png')
    slot.save(slot_path, 'PNG', optimize=True)
    print('bar_slot.png  %dx%d  %d bytes' % (slot.width, slot.height, os.path.getsize(slot_path)))

    # The golden fill with the blue glow at its leading edge.
    fill = Image.open(os.path.join(src, '进度.png')).convert('RGBA')
    fill_path = os.path.join(dst, 'bar_fill.png')
    fill.save(fill_path, 'PNG', optimize=True)
    print('bar_fill.png  %dx%d  %d bytes (body 0..%d, cap %d..%d)' % (
        fill.width, fill.height, os.path.getsize(fill_path),
        BAR_BODY_END, BAR_CAP_START, BAR_CAP_END))

    # 进度百分比.png is the "72%" sample of the percentage style. The number
    # has to follow the real progress, so it is drawn at runtime instead of
    # being shipped as a fixed image.
    print('percent       drawn at runtime (the asset is a static "72%" sample)')


if __name__ == '__main__':
    main()
