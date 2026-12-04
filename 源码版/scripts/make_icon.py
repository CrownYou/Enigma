"""Generate the Enigma M56 application icon (build/icon.ico)."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math
import os

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Dark wooden rounded square, built on an opaque layer so the grain
# does not punch transparent stripes into the icon.
r = 190
base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
bd = ImageDraw.Draw(base)
bd.rounded_rectangle([20, 20, S - 20, S - 20], radius=r, fill=(24, 15, 8, 255))
for y in range(24, S - 22, 18):
    tone = (39, 24, 13, 255) if (y // 18) % 4 else (48, 30, 16, 255)
    bd.line([(34, y), (S - 34, y)], fill=tone, width=4)
bd.rounded_rectangle([20, 20, S - 20, S - 20], radius=r, outline=(112, 78, 38, 255), width=10)
img.alpha_composite(base)
d = ImageDraw.Draw(img)
d.rounded_rectangle([42, 42, S - 42, S - 42], radius=170, outline=(196, 150, 72, 90), width=4)

cx = cy = S / 2

# Outer glow
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([cx - 360, cy - 360, cx + 360, cy + 360], fill=(255, 172, 54, 90))
glow = glow.filter(ImageFilter.GaussianBlur(55))
img.alpha_composite(glow)

# Brass outer ring
d.ellipse([cx - 350, cy - 350, cx + 350, cy + 350], fill=(24, 15, 7, 255))
d.ellipse([cx - 350, cy - 350, cx + 350, cy + 350], outline=(124, 84, 28, 255), width=24)
d.ellipse([cx - 338, cy - 338, cx + 338, cy + 338], outline=(236, 194, 112, 255), width=10)
d.ellipse([cx - 320, cy - 320, cx + 320, cy + 320], outline=(90, 60, 22, 255), width=6)

# Knurled tick ring
for i in range(72):
    a = i * (2 * math.pi / 72)
    r1 = 302
    r2 = 330 if i % 3 == 0 else 317
    x1, y1 = cx + math.cos(a) * r1, cy + math.sin(a) * r1
    x2, y2 = cx + math.cos(a) * r2, cy + math.sin(a) * r2
    d.line([(x1, y1), (x2, y2)], fill=(206, 164, 88, 230), width=5 if i % 3 == 0 else 3)

# Inner dial
d.ellipse([cx - 272, cy - 272, cx + 272, cy + 272], fill=(18, 13, 8, 255))
d.ellipse([cx - 272, cy - 272, cx + 272, cy + 272], outline=(198, 154, 78, 255), width=8)
d.ellipse([cx - 250, cy - 250, cx + 250, cy + 250], outline=(78, 54, 25, 255), width=4)

# Rotor window marks
for i in range(56):
    a = -math.pi / 2 + i * (2 * math.pi / 56)
    r1 = 236
    r2 = 248
    x1, y1 = cx + math.cos(a) * r1, cy + math.sin(a) * r1
    x2, y2 = cx + math.cos(a) * r2, cy + math.sin(a) * r2
    d.line([(x1, y1), (x2, y2)], fill=(120, 96, 55, 220), width=2)

# Letter E
font = None
for path in [
    r"C:\Windows\Fonts\georgiab.ttf",
    r"C:\Windows\Fonts\georgia.ttf",
    r"C:\Windows\Fonts\timesbd.ttf",
    r"C:\Windows\Fonts\constanb.ttf",
]:
    if os.path.exists(path):
        try:
            font = ImageFont.truetype(path, 420)
            break
        except Exception:
            pass
if font is None:
    font = ImageFont.load_default()

text = "E"
bbox = d.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
tx = cx - tw / 2 - bbox[0]
ty = cy - th / 2 - bbox[1] - 18

# Letter shadow / engraved effect
d.text((tx + 6, ty + 8), text, font=font, fill=(0, 0, 0, 190))
d.text((tx, ty), text, font=font, fill=(245, 218, 160, 255))
# Subtle highlight along top of letter
d.text((tx - 2, ty - 2), text, font=font, fill=(255, 244, 207, 90))

# M56 plate
small = None
for path in [r"C:\Windows\Fonts\bahnschrift.ttf", r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]:
    if os.path.exists(path):
        try:
            small = ImageFont.truetype(path, 70)
            break
        except Exception:
            pass
if small is None:
    small = ImageFont.load_default()
label = "M 5 6"
lb = d.textbbox((0, 0), label, font=small)
lw = lb[2] - lb[0]
d.rounded_rectangle([cx - lw / 2 - 28, cy + 245, cx + lw / 2 + 28, cy + 330], radius=12,
                    fill=(14, 10, 6, 255), outline=(168, 126, 58, 255), width=3)
d.text((cx - lw / 2, cy + 248 - lb[1]), label, font=small, fill=(226, 190, 116, 255))

# Small screws at corners
for sx, sy in [(80, 80), (S - 80, 80), (80, S - 80), (S - 80, S - 80)]:
    d.ellipse([sx - 16, sy - 16, sx + 16, sy + 16], fill=(58, 40, 18, 255), outline=(180, 138, 68, 255), width=3)
    d.line([(sx - 9, sy), (sx + 9, sy)], fill=(30, 20, 9, 255), width=3)

os.makedirs("build", exist_ok=True)
img.save("build/icon.png")
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
img.save("build/icon.ico", format="ICO", sizes=sizes)
print("wrote build/icon.ico", img.size)
