"""Bounded local OCR preprocessing and layout extraction."""
import csv
import io
import os
import shutil
import subprocess
import tempfile
from collections import defaultdict
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat


def _analysis_image(raw):
    with Image.open(io.BytesIO(raw)) as source:
        if source.width * source.height > 48_000_000:
            raise ValueError("Image is too large for local OCR.")
        image = ImageOps.exif_transpose(source).convert("L")
    image.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
    return image


def _quality(image):
    sample = image.copy()
    sample.thumbnail((480, 480))
    illumination = sample.filter(ImageFilter.GaussianBlur(max(6, min(sample.size) / 20)))
    corners = [ImageStat.Stat(illumination.crop((x, y, x+1, y+1))).mean[0]
               for x in (0, illumination.width-1) for y in (0, illumination.height-1)]
    edge = sample.filter(ImageFilter.FIND_EDGES)
    if min(edge.size) > 4:
        edge = edge.crop((2, 2, edge.width-2, edge.height-2))
    return ImageStat.Stat(sample).stddev[0], max(corners)-min(corners), ImageStat.Stat(edge).mean[0]


def _enhance(image, contrast, uneven, sharpness):
    if uneven > 50:
        background = image.copy()
        background.thumbnail((180, 180))
        background = background.filter(ImageFilter.GaussianBlur(8)).resize(image.size, Image.Resampling.BILINEAR)
        image = ImageChops.subtract(image, background, offset=205)
    if contrast < 45:
        sample = image.copy()
        sample.thumbnail((480, 480))
        noise = ImageChops.difference(sample, sample.filter(ImageFilter.MedianFilter(3)))
        if ImageStat.Stat(noise).mean[0] > 5:
            image = image.filter(ImageFilter.MedianFilter(3))
    if contrast < 45 or uneven > 50:
        image = ImageOps.autocontrast(image, cutoff=1)
    if sharpness < 8:
        image = image.filter(ImageFilter.UnsharpMask(radius=1.2, percent=120, threshold=4))
    return image


def preprocess(raw):
    image = _analysis_image(raw)
    return _enhance(image, *_quality(image))


def _document_copy(image):
    """Straighten a clearly bounded page when the optional OpenCV decoder is installed."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return image
    sample = image.copy()
    sample.thumbnail((700, 700))
    edges = cv2.Canny(np.asarray(sample), 55, 150)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    area = sample.width * sample.height
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:5]:
        ratio = cv2.contourArea(contour) / area
        if not .42 <= ratio <= .90:
            continue
        quad = cv2.approxPolyDP(contour, .02 * cv2.arcLength(contour, True), True)
        if len(quad) != 4 or not cv2.isContourConvex(quad):
            continue
        points = quad.reshape(4, 2).astype("float32")
        total, difference = points.sum(axis=1), points[:, 0]-points[:, 1]
        order = [total.argmin(), difference.argmax(), total.argmax(), difference.argmin()]
        if len(set(order)) != 4:
            continue
        points = points[order] * np.array([image.width/sample.width, image.height/sample.height], dtype=np.float32)
        a, b, c, d = points
        width = int(max(np.linalg.norm(a-b), np.linalg.norm(d-c)))
        height = int(max(np.linalg.norm(a-d), np.linalg.norm(b-c)))
        if min(width, height) < 140:
            continue
        target = np.array([(0, 0), (width-1, 0), (width-1, height-1), (0, height-1)], dtype=np.float32)
        transform = cv2.getPerspectiveTransform(points, target)
        return Image.fromarray(cv2.warpPerspective(np.asarray(image), transform, (width, height)))
    return image


def _adaptive_copy(image):
    background = image.filter(ImageFilter.GaussianBlur(max(7, min(image.size) / 45)))
    return ImageChops.subtract(image, background, offset=128).point(lambda value: 255 if value >= 115 else 0)


def parse_layout(tsv, width, height):
    lines = defaultdict(list)
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t"):
        if row.get("level") != "5" or not row.get("text", "").strip():
            continue
        try:
            key = row["block_num"], row["par_num"], row["line_num"]
            rect = tuple(int(row[k]) for k in ("left", "top", "width", "height"))
        except (ValueError, KeyError, TypeError):
            continue
        if len(lines) >= 300 and key not in lines:
            break
        lines[key].append((row["text"].strip(), rect))
    regions = []
    for words in lines.values():
        text = " ".join(word for word, _ in words)[:350]
        x = min(rect[0] for _, rect in words)
        y = min(rect[1] for _, rect in words)
        right = max(rect[0] + rect[2] for _, rect in words)
        bottom = max(rect[1] + rect[3] for _, rect in words)
        bounds = [max(0, min(1, value)) for value in (x / width, y / height, right / width, bottom / height)]
        regions.append({"text": text, "bounds": bounds})
    return "\n".join(line["text"] for line in regions)[:40000], regions


@lru_cache(maxsize=8)
def _installed_languages(binary, data_dir):
    try:
        result = subprocess.run([binary, "--list-langs"], capture_output=True, check=True, timeout=5)
        return frozenset(line.strip() for line in result.stdout.decode("utf-8", "replace").splitlines()
                if line.strip() and line.strip().isascii() and line.strip().replace("_", "").isalnum())
    except (OSError, subprocess.SubprocessError):
        return set()


def installed_languages(binary):
    return _installed_languages(binary, os.environ.get("TESSDATA_PREFIX", ""))


def requested_languages(binary):
    requested = os.environ.get("LIFEGRAPH_OCR_LANG", "eng+hin").split("+")
    installed = installed_languages(binary)
    return requested, list(dict.fromkeys(language for language in requested if language in installed))


def ocr_environment():
    return {"OMP_THREAD_LIMIT": "2", **os.environ}


def _read_tsv(binary, path, languages, mode):
    result = subprocess.run([binary, str(path), "stdout", "-l", "+".join(languages),
                             "--psm", str(mode), "tsv"], capture_output=True, check=True, timeout=16, env=ocr_environment())
    return result.stdout.decode("utf-8", "replace")


def _score(tsv):
    confidence, count = 0.0, 0
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t"):
        token = row.get("text", "").strip()
        if row.get("level") != "5" or not any(char.isalnum() for char in token):
            continue
        try:
            score = float(row.get("conf", "-1"))
        except (TypeError, ValueError):
            continue
        if 0 <= score <= 100:
            confidence += score
            count += 1
    return confidence / max(1, count), count


def recognize_image(raw):
    binary = shutil.which("tesseract")
    if not binary:
        return "", ["Tesseract is unavailable. You can enter or correct the text manually."], []
    try:
        original = _analysis_image(raw)
        quality = _quality(original)
        page = _document_copy(original)
        image = _enhance(page, *(_quality(page) if page is not original else quality))
        requested, picked = requested_languages(binary)
        if not picked:
            return "", ["The requested local OCR languages are unavailable."], []
        warnings = []
        if len(picked) != len(set(requested)):
            warnings.append("Local OCR languages used: " + ", ".join(picked) + ".")
        if page is not original:
            warnings.append("OCR used a straightened page copy. Region bounds refer to that copy.")
        if quality[2] < 2.5:
            warnings.append("Low edge detail suggests blur or a low-text image. Review extracted fields.")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "capture.png"
            image.save(path)
            tsv = _read_tsv(binary, path, picked, 3)
            confidence, words = _score(tsv)
            if confidence < 72 or words < 4:
                try:
                    mode = 12 if words < 4 and "osd" in installed_languages(binary) else 11
                    if quality[1] > 50 or quality[0] < 25:
                        _adaptive_copy(image).save(path)
                    fallback = _read_tsv(binary, path, picked, mode)
                    score, count = _score(fallback)
                    if score * min(count, 12) > confidence * min(words, 12):
                        tsv, confidence = fallback, score
                except (OSError, subprocess.SubprocessError):
                    warnings.append("The second OCR pass failed. Review the available text.")
        text, regions = parse_layout(tsv, *image.size)
        if not text.strip():
            warnings.append("No readable text detected. Review the original image or enter text manually.")
        elif confidence < 65:
            warnings.append("Low OCR confidence. Review extracted text and dates before saving actions.")
        return text, warnings, regions
    except (OSError, ValueError, Image.DecompressionBombError, subprocess.SubprocessError):
        return "", ["Local OCR failed or timed out. You can still review the original."], []
