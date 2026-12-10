"""Builds the knowledge base for the R+ support assistant artifact from the same
story the PDF uses (generar_faq.py), so the page and the PDF never disagree.

Output (docs/faq/asistente/site/):
  kb.json      version; categorias (chapter groups); pdf (file, generado, paginas, bytes, sha);
               one record per section: key, title, parent, cat, blocks (text / img), aliases
  guia.pdf     copy of R+_Guia_y_FAQ.pdf for the page's download button
  img/*.webp   the screenshots, downscaled for the web
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FAQ = os.path.dirname(HERE)
sys.path.insert(0, FAQ)

import generar_faq as g  # noqa: E402
from pdfkit import Anchor  # noqa: E402
from reportlab.platypus import Paragraph, Table, KeepTogether, Image  # noqa: E402
from PIL import Image as PImg  # noqa: E402

SITE = os.path.join(HERE, 'site')
IMG_OUT = os.path.join(SITE, 'img')
os.makedirs(IMG_OUT, exist_ok=True)


def run_sections():
    for fn in g.SECCIONES:
        fn()


def pdf_meta():
    """Copy the built PDF next to the page (site/guia.pdf) and describe it for the download button."""
    import datetime
    import hashlib
    import shutil
    from pypdf import PdfReader
    if not os.path.exists(g.OUT):
        print('Sin PDF: corre primero generar_faq.py')
        return None
    dst = os.path.join(SITE, 'guia.pdf')
    shutil.copyfile(g.OUT, dst)
    with open(g.OUT, 'rb') as fh:
        sha = hashlib.sha256(fh.read()).hexdigest()[:12]
    return {
        'file': 'guia.pdf',
        'generado': datetime.date.fromtimestamp(os.path.getmtime(g.OUT)).isoformat(),
        'paginas': len(PdfReader(g.OUT).pages),
        'bytes': os.path.getsize(g.OUT),
        'sha': sha,
    }


def walk(flows, out):
    for f in flows:
        if isinstance(f, Anchor):
            out.append(('anchor', f))
        elif isinstance(f, Paragraph):
            t = f.getPlainText().replace('\xa0', ' ').strip()
            if t:
                out.append(('text', t))
        elif isinstance(f, Image):
            out.append(('img', os.path.splitext(os.path.basename(f.filename))[0]))
        elif isinstance(f, KeepTogether):
            walk(f._content, out)
        elif isinstance(f, Table):
            rows = getattr(f, '_cellvalues', [])
            for row in rows:
                cells = []
                for c in row:
                    sub = []
                    walk(c if isinstance(c, (list, tuple)) else [c], sub)
                    for kind, v in sub:
                        if kind == 'img':
                            out.append(('img', v))
                        elif kind == 'text':
                            cells.append(v)
                if cells:
                    out.append(('text', ' | '.join(cells)))


def main():
    run_sections()
    items = []
    walk(g.story, items)
    sections, cur, parent = [], None, None
    for kind, v in items:
        if kind == 'anchor' and not v.title:
            if cur is not None:
                cur.setdefault('aliases', []).append(v.key)
            continue
        if kind == 'anchor':
            if v.level == 0:
                parent = v.key
            cur = {'key': v.key, 'title': v.title, 'parent': None if v.level == 0 else parent, 'blocks': []}
            sections.append(cur)
        elif cur is not None:
            if kind == 'text' and v == cur['title']:
                continue
            cur['blocks'].append({'t': v} if kind == 'text' else {'img': v})
    used = set()
    for s in sections:
        for b in s['blocks']:
            if 'img' in b:
                used.add(b['img'])
    for name in sorted(used):
        src = os.path.join(FAQ, 'img', name + '.png')
        if not os.path.exists(src):
            continue
        with PImg.open(src) as im:
            im = im.convert('RGB')
            im.thumbnail((1100, 1100))
            im.save(os.path.join(IMG_OUT, name + '.webp'), 'WEBP', quality=72, method=6)
    for s in sections:
        if s['key'].startswith('mes-tecnico') or s['parent'] == 'mes-tecnico':
            s['internal'] = True
    cat_of = {k: t for t, ks in g.CATEGORIAS for k in ks}
    for s in sections:
        s['cat'] = cat_of.get(s['parent'] or s['key'], 'Otros temas')
    sections = [s for s in sections if s['blocks']]
    with open(os.path.join(SITE, 'kb.json'), 'w') as fh:
        # categorias: chapter groups for the guide list, in order ({titulo, claves: first-level keys}).
        kb = {'version': g.VERSION, 'categorias': [{'titulo': t, 'claves': ks} for t, ks in g.CATEGORIAS], 'sections': sections}
        pdf = pdf_meta()
        if pdf:
            kb['pdf'] = pdf
        json.dump(kb, fh, ensure_ascii=False, separators=(',', ':'))
    total = sum(len(json.dumps(s, ensure_ascii=False)) for s in sections)
    print(f'{len(sections)} secciones, {len(used)} imágenes, kb ≈ {total // 1024} KB')


if __name__ == '__main__':
    main()
