"""Plan vs product, one pair per state: the approved screenshot's strip cropped
out, the product's capture of the same state underneath, both at 2x and the
same width, for a person to compare.

  pnpm nx build web
  pnpm exec playwright test --config apps/web/playwright.config.ts governance -g "against the plan"
  python3 specs/20260929-230000-finding-text-timeline/plan/compare.py [out-dir]

Needs Pillow. Writes pair-<state>.png and plan-vs-ours.png to out-dir (default
/tmp/finding-timeline-plan). The automated checks are the e2e and the layout
tests; this is the look."""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
PLAN = os.path.join(ROOT, 'specs/20260929-230000-finding-text-timeline') + '/'
OURS = os.path.join(ROOT, 'apps/web/test/e2e/__screenshots__/plan') + '/'
OUT = (sys.argv[1] if len(sys.argv) > 1 else '/tmp/finding-timeline-plan').rstrip('/') + '/'
os.makedirs(OUT, exist_ok=True)

# (state, plan image, crop box in the plan image's own pixels)
PAIRS = [
    ('reading-line2', 'plan/V1-reading-line2.png', (330, 173, 2321, 529)),
    ('reading-line3', 'design-variant1.png', (330, 0, 2321, 356)),
    ('hover-range', 'plan/V1-hover-range.png', (330, 0, 2321, 356)),
    ('crash', 'plan/V1-crash.png', (131, 215, 2121, 422)),
    ('phone-dark', 'plan/V1-phone-dark.png', (79, 0, 725, 290)),
]

try:
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 26)
except Exception:
    font = None

sheets = []
for name, plan, box in PAIRS:
    a = Image.open(PLAN + plan).convert('RGB').crop(box)
    b = Image.open(OURS + name + '.png').convert('RGB')
    if b.width != a.width:
        b = b.resize((a.width, round(b.height * a.width / b.width)), Image.LANCZOS)
    W = a.width + 40
    H = a.height + b.height + 130
    out = Image.new('RGB', (W, H), (228, 228, 228))
    d = ImageDraw.Draw(out)
    d.text((20, 12), f'{name}: THE PLAN', fill=(40, 40, 40), font=font)
    out.paste(a, (20, 50))
    d.text((20, 60 + a.height), f'{name}: OURS', fill=(40, 40, 40), font=font)
    out.paste(b, (20, 100 + a.height))
    out.save(OUT + f'pair-{name}.png')
    sheets.append(out)
    print(name, 'plan', a.size, 'ours', b.size)

W = max(s.width for s in sheets)
H = sum(s.height for s in sheets)
full = Image.new('RGB', (W, H), (255, 255, 255))
y = 0
for s in sheets:
    full.paste(s, (0, y))
    y += s.height
full.save(OUT + 'plan-vs-ours.png')
print('sheet', full.size)
