# HomePi icon

The sources of every icon in `public/icons/` (v1.93.1). One drawing, three levels of detail, because a
512 px drawing shrunk to 16 px is a blur:

| Source | Used for | Detail |
|---|---|---|
| `mark.svg` | `web-app-manifest-192x192.png`, `web-app-manifest-512x512.png` (purpose `any`) | chimney, beacon, glow |
| `mark-fullbleed.svg` | `apple-touch-icon.png` (180 px, iOS draws its own corners) | as `mark.svg`, square |
| `mark-maskable.svg` | `maskable-192x192.png`, `maskable-512x512.png` (purpose `maskable`) | as `mark.svg`, square, scaled into the 80 % safe circle |
| `mark-small.svg` | `favicon-96x96.png`, 48 px in `favicon.ico`, the 28 px logo in `App.jsx` | no chimney, no beacon, heavier lines |
| `mark-tiny.svg` | `favicon.svg`, 16 and 32 px in `favicon.ico` | house and P only |

Colours are the dashboard tokens: `--bg` #0A0C11, `--text` #EEF0F7, `--accent` #2F8CFF, `--accent-vivid` #4FA3FF.

Render (librsvg, which draws the glow filter; Pillow for the .ico):

```bash
cd apps/dashboard
rsvg-convert -w 512 branding/mark.svg           -o public/icons/web-app-manifest-512x512.png
rsvg-convert -w 192 branding/mark.svg           -o public/icons/web-app-manifest-192x192.png
rsvg-convert -w 512 branding/mark-maskable.svg  -o public/icons/maskable-512x512.png
rsvg-convert -w 192 branding/mark-maskable.svg  -o public/icons/maskable-192x192.png
rsvg-convert -w 180 branding/mark-fullbleed.svg -o public/icons/apple-touch-icon.png
rsvg-convert -w 96  branding/mark-small.svg     -o public/icons/favicon-96x96.png
cp branding/mark-tiny.svg public/icons/favicon.svg
python3 -c "
import subprocess, io
from PIL import Image
r = lambda f, w: Image.open(io.BytesIO(subprocess.run(['rsvg-convert', '-w', str(w), f], capture_output=True, check=True).stdout))
r('branding/mark-small.svg', 48).save('public/icons/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)],
    append_images=[r('branding/mark-tiny.svg', 16), r('branding/mark-tiny.svg', 32)])"
```
