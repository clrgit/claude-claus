#!/bin/sh
# Make the app icons of the PWA (web/public/icon-*.png, apple-touch-icon.png) from the favicon:
# its crab on the dark background, one icon pixel per crab pixel on a 26-pixel canvas (the crab
# takes the middle 60%, so a round or squircle mask, "maskable", never cuts it), then blown up
# pixel for pixel. Needs ImageMagick. Run it again when favicon.svg changes; the PNGs are committed.
set -e
cd "$(dirname "$0")/../web/public"
tmp="${TMPDIR:-/tmp}/claus-icon"
sed -n '/<svg/,$p' favicon.svg | sed '1d;$d' > "$tmp.inner"
{
  echo '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="-5 -6 26 26" shape-rendering="crispEdges">'
  echo '<rect x="-5" y="-6" width="26" height="26" fill="#16171b"/>'
  cat "$tmp.inner"
  echo '</svg>'
} > "$tmp.svg"
magick -density 96 "$tmp.svg" +antialias "$tmp.png"
for s in 192 512 180; do
  name=icon-$s.png
  [ $s = 180 ] && name=apple-touch-icon.png
  magick "$tmp.png" -filter point -resize ${s}x$s -strip "$name"
done
rm -f "$tmp.inner" "$tmp.svg" "$tmp.png"
