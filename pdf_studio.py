"""Local PDF Studio operations. Page numbers in API recipes are zero-based."""
import base64
import io
import shutil
import subprocess
import tempfile
import zipfile
from contextlib import ExitStack
from pathlib import Path

import pymupdf as pdf
from PIL import Image, ImageOps

MAX_PAGES = 100
MAX_SOURCES = 10
SIZES = {"a4": (595, 842), "letter": (612, 792)}


class StudioError(ValueError):
    pass


def number(value, low, high):
    if type(value) not in (int, float) or not low <= value <= high:
        raise StudioError("An editing setting is out of range.")
    return value


def open_source(raw, mime):
    if mime == "application/pdf":
        doc = pdf.open(stream=raw, filetype="pdf")
        if doc.needs_pass or not doc.is_pdf or not len(doc):
            doc.close()
            raise StudioError("This PDF is locked, empty or unreadable.")
        permissions = pdf.PDF_PERM_COPY | pdf.PDF_PERM_MODIFY | pdf.PDF_PERM_ASSEMBLE
        if doc.metadata.get("encryption") and doc.permissions & permissions != permissions:
            doc.close()
            raise StudioError("This PDF restricts copying or editing.")
        return doc
    if not mime.startswith("image/"):
        raise StudioError("Choose a PDF, PNG, JPEG or WEBP file.")
    with Image.open(io.BytesIO(raw)) as image:
        image = ImageOps.exif_transpose(image).convert("RGB")
        image.thumbnail((2400, 2400))
        output = io.BytesIO()
        image.save(output, "JPEG", quality=94)
    doc = pdf.open()
    page = doc.new_page(width=image.width, height=image.height)
    page.insert_image(page.rect, stream=output.getvalue())
    return doc


def pixmap(page, size):
    ratio = size / max(page.rect.width, page.rect.height, 1)
    return page.get_pixmap(matrix=pdf.Matrix(ratio, ratio), colorspace=pdf.csRGB)


def inspect_source(raw, name, mime):
    with open_source(raw, mime) as doc:
        if len(doc) > MAX_PAGES:
            raise StudioError(f"PDF Studio accepts up to {MAX_PAGES} pages per source.")
        pages = []
        for page in doc:
            image = pixmap(page, 162).tobytes("jpeg", jpg_quality=68)
            pages.append({"width": page.rect.width, "height": page.rect.height,
                          "text": page.get_text()[:6000],
                          "thumbnail": base64.b64encode(image).decode("ascii")})
        return {"name": name, "mime": mime, "bytes": len(raw), "pages": pages}


def page_crop(page, margins):
    if not isinstance(margins, list) or len(margins) != 4:
        raise StudioError("Enter four crop offsets.")
    left, top, right, bottom = [number(value, 0, 95) / 100 for value in margins]
    if left + right >= .96 or top + bottom >= .96:
        raise StudioError("Leave at least 5% of the page visible.")
    visible = page.rect
    rect = pdf.Rect(visible.width * left, visible.height * top,
                    visible.width * (1 - right), visible.height * (1 - bottom))
    # set_cropbox expects unrotated source coordinates.
    rect = rect * page.derotation_matrix
    return rect + (page.cropbox.x0, page.cropbox.y0, page.cropbox.x0, page.cropbox.y0)


def append_page(output, source, index, recipe, options, image_source):
    rotation = number(recipe.get("rotation", 0), 0, 270)
    if rotation not in (0, 90, 180, 270):
        raise StudioError("Choose a right-angle rotation.")
    margins = recipe.get("crop", [0, 0, 0, 0])
    output.insert_pdf(source, from_page=index, to_page=index)
    page = output[-1]
    box = page_crop(page, margins)
    if any(margins):
        page.set_cropbox(box)
    page.set_rotation((page.rotation + rotation) % 360)
    size = options.get("size", "original")
    orientation = options.get("orientation", "auto")
    margin = options.get("margin", 0)
    if image_source and (size != "original" or orientation != "auto" or margin):
        with pdf.open() as fitted:
            width, height = SIZES.get(size, (page.rect.width, page.rect.height))
            if orientation == "landscape" or (orientation == "auto" and page.rect.width > page.rect.height):
                width, height = max(width, height), min(width, height)
            elif orientation == "portrait":
                width, height = min(width, height), max(width, height)
            if min(width, height) <= 2 * margin:
                raise StudioError("Margins leave no room for this image.")
            target = fitted.new_page(width=width, height=height)
            target.show_pdf_page(pdf.Rect(margin, margin, width-margin, height-margin), output, len(output)-1)
            output.delete_page(len(output)-1)
            output.insert_pdf(fitted)


def ocr_page(page):
    command = shutil.which("tesseract")
    if not command:
        raise StudioError("Install local Tesseract to add a searchable OCR layer.")
    from recognition_ocr import ocr_environment, requested_languages
    _, languages = requested_languages(command)
    if not languages:
        raise StudioError("The requested local OCR languages are unavailable.")
    with tempfile.TemporaryDirectory() as folder:
        image = Path(folder) / "page.png"
        output = Path(folder) / "recognized"
        image.write_bytes(pixmap(page, 2200).tobytes("png"))
        try:
            subprocess.run([command, str(image), str(output), "-l",
                            "+".join(languages), "pdf"],
                           capture_output=True, check=True, timeout=40, env=ocr_environment())
        except (subprocess.SubprocessError, OSError) as exc:
            raise StudioError("Local OCR failed for a page. Retry without OCR or check Tesseract.") from exc
        return output.with_suffix(".pdf").read_bytes()


def compose(sources, recipe, options):
    if not isinstance(recipe, list) or not 1 <= len(recipe) <= MAX_PAGES:
        raise StudioError(f"Choose 1 to {MAX_PAGES} output pages.")
    if not isinstance(options, dict):
        raise StudioError("Invalid output options.")
    if options.get("size", "original") not in ("original", *SIZES) or options.get("orientation", "auto") not in ("auto", "portrait", "landscape"):
        raise StudioError("Invalid page size or orientation.")
    number(options.get("margin", 0), 0, 100)
    quality = options.get("quality")
    if quality is not None:
        number(quality, 25, 95)
    if options.get("ocr") and len(recipe) > 12:
        raise StudioError("Searchable OCR supports up to 12 pages per export.")
    with ExitStack() as stack:
        docs = [stack.enter_context(open_source(raw, mime)) for raw, _, mime in sources]
        output = stack.enter_context(pdf.open())
        for item in recipe:
            if not isinstance(item, dict):
                raise StudioError("Invalid page entry.")
            source = item.get("source")
            index = item.get("page")
            if type(source) is not int or not 0 <= source < len(docs) or type(index) is not int or not 0 <= index < len(docs[source]):
                raise StudioError("A selected source page is unavailable.")
            append_page(output, docs[source], index, item, options, sources[source][2].startswith("image/"))
        if options.get("ocr"):
            for index in range(len(output)):
                page = output[index]
                if page.get_text().strip():
                    continue
                # Add only the invisible recognized text. The original page stays intact.
                with pdf.open(stream=ocr_page(page), filetype="pdf") as recognized:
                    for line in recognized[0].get_text("dict")["blocks"]:
                        for row in line.get("lines", []):
                            for span in row["spans"]:
                                text = span["text"].strip()
                                if not text:
                                    continue
                                bounds = pdf.Rect(span["bbox"])
                                sx = page.rect.width / recognized[0].rect.width
                                sy = page.rect.height / recognized[0].rect.height
                                point = pdf.Point(span["origin"][0]*sx, span["origin"][1]*sy)
                                previous = page.rotation
                                point = point * page.derotation_matrix
                                page.insert_text(point, text, fontsize=max(1, bounds.height*sy*.72), render_mode=3, rotate=previous)
        if quality is not None:
            if not hasattr(output, "rewrite_images"):
                raise StudioError("Image recompression needs the current PyMuPDF dependency.")
            quality = int(quality)
            output.rewrite_images(dpi_threshold=260 if quality > 70 else 175,
                                  dpi_target=210 if quality > 70 else 145, quality=quality,
                                  bitonal=False)
        return output.tobytes(garbage=4, deflate=True, use_objstms=1)


def export_document(sources, recipe, options, kind):
    data = compose(sources, recipe, options)
    if kind == "pdf":
        return data, "application/pdf"
    with pdf.open(stream=data, filetype="pdf") as doc:
        if kind in ("png", "preview"):
            if len(doc) != 1:
                raise StudioError("Choose one page to export an image.")
            page = doc[0]
            return pixmap(page, 1350 if kind == "preview" else 2000).tobytes("png"), "image/png"
        if kind == "split":
            result = io.BytesIO()
            with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED) as archive:
                for index in range(len(doc)):
                    with pdf.open() as part:
                        part.insert_pdf(doc, from_page=index, to_page=index)
                        archive.writestr(f"page-{index + 1:03}.pdf", part.tobytes(garbage=4, deflate=True))
            return result.getvalue(), "application/zip"
    raise StudioError("Unknown document export.")
