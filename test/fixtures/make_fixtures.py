"""Generates the test images in this folder (run with Python 3 + Pillow).

Every file carries known, fake metadata so the tests can check that Pixel Hush
finds it and removes it. Coordinates point at a public landmark (Eiffel Tower).
"""
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw
from PIL.PngImagePlugin import PngInfo

HERE = Path(__file__).parent
LAT, LON = (48, 51, 30.24), (2, 17, 40.2)  # 48.85840 N, 2.29450 E

XMP = (
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    '<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmp:CreatorTool="Fake Editor 2.0" photoshop:City="Paris" '
    'photoshop:Country="France"><dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator>'
    '</rdf:Description></rdf:RDF></x:xmpmeta>'
)


def picture(size=(64, 48)):
    img = Image.new("RGB", size, (90, 140, 220))
    d = ImageDraw.Draw(img)
    d.rectangle([8, 8, 40, 30], fill=(240, 200, 60))
    d.ellipse([30, 20, 60, 44], fill=(200, 60, 90))
    return img


def exif_block(orientation=6):
    ex = Image.Exif()
    ex[0x010F] = "TestCam"
    ex[0x0110] = "TestCam X100"
    ex[0x0112] = orientation
    ex[0x0131] = "FakeFirmware 1.0"
    ex[0x013B] = "Jane Example"
    ex[0x0132] = "2024:06:01 14:22:10"
    sub = ex.get_ifd(0x8769)
    sub[0x9003] = "2024:06:01 14:22:10"
    sub[0x9011] = "+02:00"
    sub[0xA431] = "SN-0042-TEST"
    sub[0xA434] = "TestLens 24mm"
    gps = ex.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = LAT
    gps[3] = "E"
    gps[4] = LON
    return ex


def icc():
    return ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def main():
    img = picture()
    # Baseline JPEG: EXIF + XMP + comment + ICC + data appended after the image.
    path = HERE / "photo.jpg"
    img.save(path, "JPEG", quality=90, exif=exif_block(), xmp=XMP.encode(), comment=b"Shot at home, do not share", icc_profile=icc())
    with open(path, "ab") as f:
        f.write(b"FAKE-MOTION-PHOTO-TRAILER" * 40)

    # Progressive JPEG with restart markers and EXIF.
    picture((80, 80)).save(
        HERE / "progressive.jpg", "JPEG", quality=85, progressive=True, exif=exif_block(1), restart_marker_blocks=1
    )

    # JPEG without any metadata at all.
    picture().save(HERE / "plain.jpg", "JPEG", quality=85)

    # PNG: AI prompt, author, EXIF (eXIf chunk), ICC.
    info = PngInfo()
    info.add_text("parameters", "a cozy cabin in the woods, Steps: 30, Seed: 1234")
    info.add_text("Author", "Jane Example")
    info.add_itxt("Description", "Family trip", lang="en", tkey="Description")
    picture().save(HERE / "image.png", "PNG", pnginfo=info, exif=exif_block(1), icc_profile=icc())

    # WebP: EXIF + XMP + ICC (extended format with VP8X).
    picture().save(HERE / "image.webp", "WEBP", quality=80, exif=exif_block(1), xmp=XMP.encode(), icc_profile=icc())

    # Animated GIF with a comment.
    frames = [picture(), picture().transpose(Image.FLIP_LEFT_RIGHT)]
    frames[0].save(HERE / "anim.gif", "GIF", save_all=True, append_images=frames[1:], duration=200, loop=0, comment=b"Made by Jane at 221B Baker Street")
    print("fixtures written to", HERE)


if __name__ == "__main__":
    main()
