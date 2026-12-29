"""Small layout kit for the R+ FAQ PDF (reportlab): styles, anchors, links,
bookmarks, callouts and step images. Content lives in generar_faq.py."""
import os
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Image,
                                Table, TableStyle, KeepTogether, PageBreak, Flowable, CondPageBreak)

FONT_DIR = os.environ.get('FAQ_FONT_DIR', '/usr/share/fonts/truetype/dejavu')
pdfmetrics.registerFont(TTFont('Sans', os.path.join(FONT_DIR, 'DejaVuSans.ttf')))
pdfmetrics.registerFont(TTFont('Sans-B', os.path.join(FONT_DIR, 'DejaVuSans-Bold.ttf')))
pdfmetrics.registerFont(TTFont('Sans-I', os.path.join(FONT_DIR, 'DejaVuSans.ttf')))
pdfmetrics.registerFont(TTFont('Mono', os.path.join(FONT_DIR, 'DejaVuSansMono.ttf')))
from reportlab.pdfbase.pdfmetrics import registerFontFamily
registerFontFamily('Sans', normal='Sans', bold='Sans-B', italic='Sans-I', boldItalic='Sans-B')

TEAL = colors.HexColor('#0f766e')
TEAL_L = colors.HexColor('#e6f4f2')
RED = colors.HexColor('#be123c')
RED_L = colors.HexColor('#fdecef')
AMBER = colors.HexColor('#b45309')
AMBER_L = colors.HexColor('#fff6e5')
INK = colors.HexColor('#1f2937')
MUTED = colors.HexColor('#6b7280')
LINE = colors.HexColor('#d9dee3')

PAGE_W, PAGE_H = A4
M = 17 * mm
CONTENT_W = PAGE_W - 2 * M

S = {
    'title': ParagraphStyle('title', fontName='Sans-B', fontSize=30, leading=36, textColor=INK),
    'subtitle': ParagraphStyle('subtitle', fontName='Sans', fontSize=14, leading=20, textColor=MUTED),
    'h1': ParagraphStyle('h1', fontName='Sans-B', fontSize=19, leading=24, textColor=TEAL, spaceBefore=4, spaceAfter=8),
    'h2': ParagraphStyle('h2', fontName='Sans-B', fontSize=13.5, leading=18, textColor=INK, spaceBefore=10, spaceAfter=5),
    'h3': ParagraphStyle('h3', fontName='Sans-B', fontSize=11, leading=15, textColor=INK, spaceBefore=6, spaceAfter=3),
    'p': ParagraphStyle('p', fontName='Sans', fontSize=9.6, leading=14, textColor=INK, spaceAfter=5),
    'small': ParagraphStyle('small', fontName='Sans', fontSize=8.2, leading=11, textColor=MUTED),
    'cap': ParagraphStyle('cap', fontName='Sans-I', fontSize=8.2, leading=11, textColor=MUTED, alignment=TA_CENTER, spaceAfter=8),
    'li': ParagraphStyle('li', fontName='Sans', fontSize=9.6, leading=14, textColor=INK, leftIndent=14, bulletIndent=3, spaceAfter=2),
    'step': ParagraphStyle('step', fontName='Sans', fontSize=9.8, leading=14, textColor=INK, leftIndent=24, spaceAfter=3),
    'toc1': ParagraphStyle('toc1', fontName='Sans-B', fontSize=10.5, leading=17, textColor=INK),
    'toc2': ParagraphStyle('toc2', fontName='Sans', fontSize=9.3, leading=14, textColor=INK, leftIndent=14),
    'cell': ParagraphStyle('cell', fontName='Sans', fontSize=8.6, leading=11.5, textColor=INK),
    'cellb': ParagraphStyle('cellb', fontName='Sans-B', fontSize=8.6, leading=11.5, textColor=INK),
    'box': ParagraphStyle('box', fontName='Sans', fontSize=9.3, leading=13.2, textColor=INK),
}

IMG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'img')
MISSING = []


def link(anchor, text):
    return f'<a href="#{anchor}" color="#0f766e"><u>{text}</u></a>'


class Anchor(Flowable):
    """Zero-size destination + optional outline entry."""

    def __init__(self, key, title=None, level=0):
        super().__init__()
        self.key, self.title, self.level = key, title, level
        self.width = self.height = 0

    def draw(self):
        c = self.canv
        c.bookmarkPage(self.key, fit='XYZ', top=c._pagesize[1])
        if self.title:
            c.addOutlineEntry(self.title, self.key, level=self.level, closed=self.level > 0)


class Doc(BaseDocTemplate):
    def __init__(self, path, footer_left):
        super().__init__(path, pagesize=A4, leftMargin=M, rightMargin=M, topMargin=15 * mm, bottomMargin=16 * mm,
                         title='R+ · Guía rápida y preguntas frecuentes', author='R+')
        self.footer_left = footer_left
        frame = Frame(M, 16 * mm, CONTENT_W, PAGE_H - 31 * mm, id='f', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([PageTemplate(id='p', frames=[frame], onPage=self._decor)])

    def _decor(self, c, doc):
        if doc.page == 1:
            return
        c.saveState()
        c.setStrokeColor(LINE)
        c.setLineWidth(0.6)
        c.line(M, 12 * mm, PAGE_W - M, 12 * mm)
        c.setFont('Sans', 7.8)
        c.setFillColor(MUTED)
        c.drawString(M, 8 * mm, self.footer_left)
        label = '↑ Volver al índice'
        w = c.stringWidth(label, 'Sans', 7.8)
        x = PAGE_W / 2 - w / 2
        c.setFillColor(TEAL)
        c.drawString(x, 8 * mm, label)
        c.linkRect('', 'indice', (x - 2, 6.5 * mm, x + w + 2, 11 * mm), relative=0, thickness=0)
        c.setFillColor(MUTED)
        c.drawRightString(PAGE_W - M, 8 * mm, f'Página {doc.page}')
        c.restoreState()


def P(text, st='p'):
    return Paragraph(text, S[st])


def bullets(items, st='li'):
    return [Paragraph(t, S[st], bulletText='•') for t in items]


def box(text_or_flows, kind='tip', title=None):
    bg, fg, default_title = {
        'tip': (TEAL_L, TEAL, 'Arreglo rápido'),
        'warn': (AMBER_L, AMBER, 'Ojo'),
        'stop': (RED_L, RED, 'Escríbeme solo si…'),
        'info': (colors.HexColor('#f3f4f6'), INK, 'Nota'),
    }[kind]
    flows = [Paragraph(f'<font color="{fg.hexval()}"><b>{title or default_title}</b></font>', S['box'])]
    if isinstance(text_or_flows, str):
        flows.append(Paragraph(text_or_flows, S['box']))
    else:
        for t in text_or_flows:
            flows.append(Paragraph(t, S['box'], bulletText='•') if isinstance(t, str) else t)
    t = Table([[flows]], colWidths=[CONTENT_W])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), bg),
        ('LINEBEFORE', (0, 0), (0, -1), 3, fg),
        ('LEFTPADDING', (0, 0), (-1, -1), 10), ('RIGHTPADDING', (0, 0), (-1, -1), 10),
        ('TOPPADDING', (0, 0), (-1, -1), 7), ('BOTTOMPADDING', (0, 0), (-1, -1), 7),
    ]))
    return [Spacer(1, 3), t, Spacer(1, 7)]


def img(name, caption=None, max_h=105 * mm, width=CONTENT_W):
    path = os.path.join(IMG_DIR, name + '.png')
    if not os.path.exists(path):
        MISSING.append(name)
        return []
    from PIL import Image as PImg
    with PImg.open(path) as im:
        w, h = im.size
    dw = width
    dh = dw * h / w
    if dh > max_h:
        dh = max_h
        dw = dh * w / h
    im = Image(path, width=dw, height=dh)
    im.hAlign = 'CENTER'
    frame = Table([[im]], colWidths=[dw + 2])
    frame.setStyle(TableStyle([('BOX', (0, 0), (-1, -1), 0.6, LINE), ('LEFTPADDING', (0, 0), (-1, -1), 0.5),
                               ('RIGHTPADDING', (0, 0), (-1, -1), 0.5), ('TOPPADDING', (0, 0), (-1, -1), 0.5),
                               ('BOTTOMPADDING', (0, 0), (-1, -1), 0.5)]))
    out = [Spacer(1, 3), frame]
    if caption:
        out.append(Paragraph(caption, S['cap']))
    else:
        out.append(Spacer(1, 8))
    return out


def steps(items, start=1):
    """items: list of (text, image_name|None, caption|None). Each step keeps its picture."""
    out = []
    for i, it in enumerate(items, start):
        text, image, cap = (list(it) + [None, None])[:3]
        badge = f'<font color="#ffffff" backColor="#0f766e"><b>&nbsp;{i}&nbsp;</b></font>'
        para = Paragraph(f'{badge}&nbsp;&nbsp;{text}', ParagraphStyle('st', parent=S['p'], spaceAfter=3, spaceBefore=4))
        block = [para]
        if image:
            block += img(image, cap)
        out.append(KeepTogether(block))
    return out


def table(rows, widths, header=True):
    data = [[Paragraph(c, S['cellb'] if (header and r == 0) else S['cell']) if isinstance(c, str) else c for c in row]
            for r, row in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    st = [('GRID', (0, 0), (-1, -1), 0.5, LINE), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
          ('LEFTPADDING', (0, 0), (-1, -1), 5), ('RIGHTPADDING', (0, 0), (-1, -1), 5),
          ('TOPPADDING', (0, 0), (-1, -1), 4), ('BOTTOMPADDING', (0, 0), (-1, -1), 4)]
    if header:
        st.append(('BACKGROUND', (0, 0), (-1, 0), TEAL_L))
    t.setStyle(TableStyle(st))
    return [t, Spacer(1, 8)]


def h1(key, title, toc):
    toc.append((0, key, title))
    return [PageBreak(), Anchor(key, title, 0), Paragraph(title, S['h1'])]


def h2(key, title, toc):
    toc.append((1, key, title))
    return [CondPageBreak(80 * mm), Anchor(key, title, 1), Paragraph(title, S['h2'])]
