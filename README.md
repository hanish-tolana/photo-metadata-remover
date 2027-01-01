<p align="center">
  <img src="app/icons/icon-192.png" width="96" height="96" alt="">
</p>

<h1 align="center">Photonym: EXIF remover, image resizer, compressor and bulk renamer</h1>

<p align="center">
  See and remove the hidden data in your photos before you share them.<br>
  GPS location, phone model, serial numbers, names and dates are removed.<br>
  Resize, shrink and rename a whole batch in the same step. Nothing is uploaded.
</p>

<p align="center">
  <a href="https://hanish-tolana.github.io/photo-metadata-remover/"><b>Use it now in your browser</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/hanish-tolana/photo-metadata-remover/releases/latest/download/Photonym-Windows-Setup.exe">Windows app</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/hanish-tolana/photo-metadata-remover/releases/latest/download/Photonym-Mac.dmg">Mac app</a>
</p>

<p align="center">

[![Watch the 41-second explainer](docs/preview.gif)](https://hanish-tolana.github.io/photo-metadata-remover/media/explainer.mp4)

</p>

---

## Why

Every photo from a phone or camera carries extra data you can't see: often the exact GPS position where it was
taken, the phone model, the camera's serial number, the owner's name and the precise time. When you send the
original file (in email, chat apps that keep originals, marketplaces, forums or cloud links), anyone can read it.
A photo taken at home can give away your address.

Photonym shows you what is hidden in each photo, then removes it.

## Features

- **Watch it find the secrets**: a light beam scans each photo and every hidden item floats up over the picture as a
  glass tag (the location, the owner's name, the phone, the date, hidden text). Then the tags are pulled into the
  center, the location pulsing red, and a green "Clean" seal appears.
- **Press and hold the photo** (or hold the Space key) to bring the removed items back for a moment, stamped
  "Removed". Let go and they disappear again.
- **Shows the full list** beside every photo: location (with a map link), names, device, serial numbers, dates,
  comments, AI-generation prompts, editing history, preview thumbnails, motion-photo video clips and more.
- **No quality loss** for JPEG, PNG, WebP and GIF. Metadata blocks are cut out and the picture data is copied byte
  for byte. The tests check this pixel for pixel. (Resize and Reduce file size draw the photo again, at the size
  and quality you choose; the app says so when they are on.)
- **One-tap presets**: Only clean, Email, Under 100 KB (for forms and applications), Website, Social post.
- **Resize**: scale by percent, set the longest side (1080, 1920, 4K or any number), or fit inside a width and
  height. The shape of the photo is always kept, and small photos are not enlarged unless you ask.
- **Reduce file size**: lower the quality with a slider, or keep every file under a limit such as 500 KB (the app
  finds the best quality that fits, and only makes the picture smaller when it has to). Save as JPEG, WebP or PNG.
  A file is never made bigger by reducing it.
- **Rename all**: give a whole batch new names with `{n}` (01, 02, 03 from any start number), `{name}` (the old
  name), `{date}` (today) and `{w}x{h}` (the size), with a live preview. Names that would clash get (2), (3).
- **Keeps what is safe**: the color profile (so colors stay accurate) and the rotation flag (so sideways photos stay
  upright). Both can be turned off.
- **Quick actions**: press Ctrl+K (⌘K on a Mac) to find any action by typing. Light, dark or automatic colours.
- **Many photos at once**: drag and drop, choose files, or paste. A running total shows how many items were
  removed. Download one at a time or all as a ZIP from the floating bar, and undo (or press Ctrl+Z) if you
  clear by mistake. On phones, you can share straight to other apps.
- **Feels like a native app**: light and dark mode, Apple-style glass, works on phones, and respects "reduce
  motion" (then the photos simply show the list and the seal, with no animation).
- **Checks its own work**: every cleaned file is scanned again, and only shows "Cleaned" when nothing is left.
- **Private by design**: no server, no account, no tracking, no network requests. Works offline once loaded, and can
  be installed as an app from the browser.
- Other formats your browser can open (HEIC in Safari, AVIF, BMP, TIFF) are re-saved as a new JPEG or PNG without
  metadata, and the app tells you when it does this.

## Download

| Platform | Download | Notes |
| --- | --- | --- |
| Any browser (phone, tablet, computer) | [Open Photonym](https://hanish-tolana.github.io/photo-metadata-remover/) | Nothing to install. Can be added to your home screen. |
| Windows 10 / 11 | [Photonym-Windows-Setup.exe](https://github.com/hanish-tolana/photo-metadata-remover/releases/latest/download/Photonym-Windows-Setup.exe) | |
| macOS 11 or newer (Apple silicon and Intel) | [Photonym-Mac.dmg](https://github.com/hanish-tolana/photo-metadata-remover/releases/latest/download/Photonym-Mac.dmg) | |

The desktop apps are not code-signed yet, so your computer will warn you the first time:

- **Windows**: SmartScreen says *"Windows protected your PC"*. Click **More info → Run anyway**.
- **macOS**: macOS says it can't verify the developer. Open **System Settings → Privacy & Security**, scroll down
  and click **Open Anyway** next to Photonym.

All builds are made and tested by GitHub Actions. You can see when each one was built under
[Actions](https://github.com/hanish-tolana/photo-metadata-remover/actions).

## What gets removed

| Kind | Examples |
| --- | --- |
| Location | GPS coordinates and altitude, place names (city, country) |
| Identity | Owner name, artist/author, copyright, creator, people tagged by photo apps |
| Device | Camera/phone make and model, lens, body and lens serial numbers, unique image ID, manufacturer notes |
| Time | Date and time taken, time zone offset, file modification time |
| Text | Descriptions, comments, keywords, IPTC captions, AI image prompts and settings |
| Hidden extras | Preview thumbnails, editing history, multi-picture data, Content Credentials (C2PA), data appended after the image (such as motion-photo videos) |

What stays: the picture itself, the color profile and the rotation flag (both optional).
Photonym does **not** change anything visible in the picture. Faces, license plates and street signs stay, so
check the photo itself before you post it.

## How it works

`app/scrub.js` reads the file's structure directly:

- **JPEG**: walks the marker segments, keeps image segments (quantization and Huffman tables, frame and scan
  headers, entropy-coded data), the JFIF header, the Adobe color-transform segment and the ICC profile, and drops
  APP1 (EXIF/XMP), APP2 MPF, APP3 to APP15 (IPTC, C2PA and others), comments and anything after the end-of-image
  marker. When the photo is rotated, a 36-byte EXIF block containing only the orientation is written back.
- **PNG**: keeps only image and color chunks (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`,
  `iCCP`, `pHYs` and similar, plus APNG animation chunks) and drops text, EXIF, time and unknown chunks. A
  rotated image keeps an `eXIf` chunk with only the orientation, like JPEG.
- **WebP**: drops `EXIF`, `XMP ` and unknown chunks, clears the matching flags in `VP8X` and fixes the RIFF size.
  A rotated image keeps an `EXIF` chunk with only the orientation, like JPEG.
- **GIF**: drops comment and application extensions except the looping setting.

It is plain JavaScript with no dependencies. The same code runs on the website and in the desktop apps (an
[Electron](https://www.electronjs.org/) shell in `desktop/`). `app/tags.js` decides which findings become tags
over the photo and where they go (always inside the picture, never overlapping), `app/tools.js` holds the rules
for sizes, size limits and names, and `app/glass.css` with
`app/fx.js` is the glass design system the interface is built on.

## Something wrong?

If a photo isn't cleaned properly, please open an issue and describe
the camera or app that made it. Please don't attach photos that contain your real location.

## Guides

- [Remove the location from a photo](https://hanish-tolana.github.io/photo-metadata-remover/guides/remove-location-from-photos.html)
- [Compress an image under 100 KB](https://hanish-tolana.github.io/photo-metadata-remover/guides/compress-image-to-100kb.html)
- [Resize and rename many photos](https://hanish-tolana.github.io/photo-metadata-remover/guides/resize-and-rename-photos-in-bulk.html)

## More free apps

- [Cadentia](https://github.com/hanish-tolana/subscription-tracker): Subscription Tracker & Renewal Reminder
- [Heliogram](https://github.com/hanish-tolana/qr-file-transfer): Offline QR File Transfer & QR Code Generator
- [Covenara](https://github.com/hanish-tolana/grc-compliance-tracker): GRC Compliance Tracker
- [Drawgate](https://github.com/hanish-tolana/usb-port-blocker): USB Port Blocker & Data Leak Prevention
- [Hushpoint](https://github.com/hanish-tolana/env-secret-scanner): .env Checker & Secret Scanner
- [Vowfolio](https://github.com/hanish-tolana/wedding-album-maker): Wedding Album Maker & Photo Book Designer

## License

Free to use, for private and paid work. All rights reserved: please do not copy, rename or sell it. See [LICENSE](LICENSE). The bundled Inter typeface (`app/fonts/`) is under the SIL Open Font License, see
[app/fonts/OFL.txt](app/fonts/OFL.txt). On Apple devices the app uses the system font instead.
