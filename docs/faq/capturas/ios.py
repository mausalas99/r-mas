#!/usr/bin/env python3
"""Screenshots of the R+ iOS app in the simulator, with the same red numbered
marks as lib.mjs. Needs baguette and Pillow. DEMO patients only
(login screen → «Ver demo»). Move between screens by hand.

  UDID=<simulator> python3 docs/faq/capturas/ios.py ui
  UDID=<simulator> python3 docs/faq/capturas/ios.py shot 98-ios-01-name 'Label' ... [--crop=top,bottom]

  python3 docs/faq/capturas/ios.py mark 98-ios-name 'x,y,w,h' ... [--crop=top,bottom]   (saved image, no simulator;
      points of the device: SCALE = image width / device width)

A mark is an accessibility label (exact, else prefix) or a box «x,y,w,h» in points.
SCALE = pixels per point (3 iPhone, 2 iPad). With box marks only, baguette is not needed.
"""
import json
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

BAGUETTE = '/opt/homebrew/bin/baguette'
UDID = os.environ.get('UDID', 'booted')
IMG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'img')
RED = (225, 29, 72)
SCALE = float(os.environ.get('SCALE', '3'))


def tree():
    out = subprocess.run([BAGUETTE, 'describe-ui', '--udid', UDID], capture_output=True, text=True, check=True).stdout
    root = json.loads(out[out.index('{'):])
    nodes = []

    def walk(n):
        nodes.append(n)
        for c in n.get('children') or []:
            walk(c)

    walk(root)
    return nodes[1:]


def name_of(n):
    return n.get('label') or n.get('title') or n.get('value') or ''


def is_box(mark):
    parts = mark.split(',')
    return len(parts) == 4 and all(p.replace('.', '').isdigit() for p in parts)


def find(nodes, mark):
    parts = mark.split(',')
    if is_box(mark):
        x, y, w, h = map(float, parts)
        return {'x': x, 'y': y, 'width': w, 'height': h}
    hits = [n for n in nodes if name_of(n) == mark] or [n for n in nodes if name_of(n).startswith(mark)]
    if not hits:
        sys.exit(f'No encontrado: {mark}')
    hits.sort(key=lambda n: n.get('role') != 'AXButton')
    return hits[0]['frame']


def draw_marks(im, frames, k):
    """Red frame + number on each frame (points); k = pixels per point."""
    dr = ImageDraw.Draw(im)
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', int(14 * k), index=1)
    for i, f in enumerate(frames, 1):
        pad = 4
        box = [max(2, (f['x'] - pad) * k), (f['y'] - pad) * k,
               min(im.width - 2, (f['x'] + f['width'] + pad) * k), (f['y'] + f['height'] + pad) * k]
        dr.rounded_rectangle(box, radius=10 * k, outline=RED, width=int(3 * k))
        cx, cy = max(13 * k, box[0]), max(13 * k, box[1])
        dr.ellipse([cx - 12 * k, cy - 12 * k, cx + 12 * k, cy + 12 * k], fill=RED)
        dr.text((cx, cy), str(i), font=font, fill='white', anchor='mm')


def shot(name, marks, crop=None):
    nodes = [] if all(map(is_box, marks)) else tree()
    with tempfile.TemporaryDirectory() as d:
        raw = os.path.join(d, 's.png')
        subprocess.run(['xcrun', 'simctl', 'io', UDID, 'screenshot', raw], check=True, capture_output=True)
        im = Image.open(raw).convert('RGB')
    draw_marks(im, [find(nodes, m) for m in marks], SCALE)
    if crop:
        top, bottom = (float(v) * SCALE for v in crop.split(','))
        im = im.crop((0, int(top), im.width, int(bottom)))
    im.thumbnail((900, 1500))
    out = os.path.join(IMG_DIR, name + '.png')
    im.save(out, optimize=True)
    print(out, im.size)


if __name__ == '__main__':
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == 'ui':
        for n in tree():
            f = n['frame']
            print(f"{n['role'][2:]:12} {int(f['x']):4},{int(f['y']):4},{int(f['width']):3},{int(f['height']):3}  {name_of(n)[:90]}")
    elif cmd == 'mark':
        path = os.path.join(IMG_DIR, args[0] + '.png')
        im = Image.open(path).convert('RGB')
        draw_marks(im, [find([], m) for m in args[1:] if not m.startswith('--crop=')], SCALE)
        for a in args[1:]:
            if a.startswith('--crop='):
                top, bottom = (float(v) * SCALE for v in a[7:].split(','))
                im = im.crop((0, int(top), im.width, int(bottom)))
        im.save(path, optimize=True)
    elif cmd == 'shot':
        crop = next((a.split('=', 1)[1] for a in args if a.startswith('--crop=')), None)
        shot(args[0], [a for a in args[1:] if not a.startswith('--crop=')], crop)
