# Explainer video

`explainer.html` is the 43-second explainer as a web page: `explainer.js` draws every frame for a given time, and
`render.mjs` turns it into a video, frame by frame, with a headless browser and ffmpeg. It uses the app's own
`glass.css`, `styles.css` and fonts, so the video always matches the app. Captions only, no voice.

The rendered files live in `app/media/` (`explainer.mp4` and `explainer-poster.jpg`) so the website can show
them, and `docs/preview.gif` is the short preview at the top of the main README.

## Re-render

You need Node.js 20+, Microsoft Edge or Google Chrome, and [ffmpeg](https://ffmpeg.org/) on your `PATH`.

```bash
# from the repository root
npm i --no-save playwright-core

# a few stills to check first (PNG files in ./stills)
node media/render.mjs media/explainer.html --stills 1.5,7,14.6,21.6,31.5 --dir stills --query owner=<username>

# the video, poster and GIF
node media/render.mjs media/explainer.html --out app/media/explainer.mp4 \
  --poster 9 --poster-out app/media/explainer-poster.jpg \
  --gif docs/preview.gif --gif-from 4.2 --gif-to 14.2 \
  --query owner=<username>
```

`--query owner=<username>` puts your GitHub user name into the address on the end card
(`<username>.github.io/pixelhush`). `render.mjs` uses Edge by default; to use Chrome instead, change
`channel: 'msedge'` to `channel: 'chrome'` near the top of the file.

After rendering, the script prints the video's format and duration and checks for black or frozen frames.

## What the video shows

All values come from the sample photo `test/fixtures/photo.jpg`: 12 hidden items (GPS 48.85840, 2.29450 in Paris,
the name Jane Example, the camera TestCam X100, the date Jun 1, 14:22, a hidden comment and 1000 bytes of data after
the image), a file that goes from 3.8 KB to 2.0 KB, and picture data that stays byte-for-byte identical (checked by
`test/scrub.test.js`).

The resize, reduce and rename scene (24 to 32 seconds) is an example batch: its numbers (4032 × 3024 to 1600 × 1200,
3.4 MB to 412 KB, `trip-{n}`) show what the tools do and are not measured from the sample photo. The README preview
GIF joins two parts of the video (4.2 to 11.4 s and 24.5 to 32.1 s); `render.mjs --gif` makes a single stretch, so
that GIF is cut with ffmpeg's `select` filter afterwards.
