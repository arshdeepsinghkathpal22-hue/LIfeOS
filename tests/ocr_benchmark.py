
"""Run with LifeOS dependencies and Tesseract on PATH: python tests/ocr_benchmark.py."""
import io
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from time import perf_counter

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from recognition_ocr import recognize_image, requested_languages


def font(size, candidates):
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def images(languages):
    bill_text = "ELECTRICITY BILL\nAMOUNT DUE: INR 820\nDUE DATE: 2027-01-15"
    title_font = font(48, ["DejaVuSans.ttf", "arial.ttf"])
    bill = Image.new("RGB", (1020, 450), "#fafafa")
    ImageDraw.Draw(bill).multiline_text((65, 70), bill_text, fill="#101010", font=title_font, spacing=30)
    rec = ("obligation", "2027-01-15")
    yield "clean printed bill", bill, bill_text, rec
    yield "blurry bill", bill.filter(ImageFilter.GaussianBlur(2.8)), bill_text, rec
    yield "low-light bill", ImageEnhance.Brightness(bill).enhance(.30), bill_text, rec
    yield "tilted bill", bill.rotate(6, Image.Resampling.BICUBIC, expand=True, fillcolor="#343434"), bill_text, rec
    shadow = Image.new("L", bill.size)
    ImageDraw.Draw(shadow).polygon([(380, 0), (1020, 0), (1020, 450), (680, 450)], fill=148)
    shadow = shadow.filter(ImageFilter.GaussianBlur(52))
    yield "shadowed bill", Image.composite(ImageEnhance.Brightness(bill).enhance(.32), bill, shadow), bill_text, rec
    yield "perspective bill", bill.transform((1120, 520), Image.Transform.PERSPECTIVE,
        (1, -.14, -25, .055, 1, -60, .00023, -.000013), Image.Resampling.BICUBIC, fillcolor="#303030"), bill_text, rec

    board = Image.new("RGB", (1020, 420), "#f2f2df")
    brush = font(53, ["segoepr.ttf", "DejaVuSans.ttf"])
    board_text = "Lecture notes\nBFS and DFS"
    ImageDraw.Draw(board).multiline_text((90, 105), board_text, fill="#173053", font=brush, spacing=22)
    yield "handwriting-style whiteboard", board, board_text, ("notes", "2027-01-11")

    chat = Image.new("RGB", (1020, 460), "#eff5eb")
    chat_text = "NOTICE DATE: 2027-01-03\nAssignment due tomorrow\nPlease bring your own calculator."
    ImageDraw.Draw(chat).multiline_text((45, 65), chat_text, fill="#19261e", font=title_font, spacing=30)
    yield "multi-message screenshot", chat, chat_text, ("assignment", "2027-01-04")

    ordinary = Image.new("RGB", (900, 530), "#446199")
    d = ImageDraw.Draw(ordinary)
    d.ellipse((550, 55, 655, 155), fill="#eabd64")
    d.polygon([(0, 440), (285, 160), (510, 380), (690, 235), (900, 420), (900, 530), (0, 530)], fill="#274f37")
    yield "non-text landscape", ordinary, "", (None, None)
    if "hin" in languages:
        notice = Image.new("RGB", (1200, 450), "white")
        hindi = "असाइनमेंट\nजमा करने की अंतिम तिथि: ०५/०१/२०२७"
        hindi_font = font(56, ["Nirmala.ttc", "NotoSansDevanagari-Regular.ttf"])
        ImageDraw.Draw(notice).multiline_text((60, 95), hindi, font=hindi_font, fill="black", spacing=35)
        yield "Hindi notice", notice, hindi, ("assignment", "2027-01-05")


def distance(expected, actual):
    row = list(range(len(actual) + 1))
    for i, char in enumerate(expected, 1):
        next_row = [i]
        for j, value in enumerate(actual, 1):
            next_row.append(min(row[j] + 1, next_row[-1] + 1, row[j-1] + (char != value)))
        row = next_row
    return row[-1]


def normalize(text):
    return re.sub(r"\s+", " ", text).strip().casefold()


def main():
    binary = shutil.which("tesseract")
    if not binary:
        raise SystemExit("Tesseract unavailable. No OCR measurements were taken.")
    _, languages = requested_languages(binary)
    if not languages:
        raise SystemExit("No configured Tesseract language data. No OCR measurements were taken.")
    print("OCR languages: "+", ".join(languages))
    corpus = []
    for name, image, expected, (kind, due) in images(languages):
        data = io.BytesIO()
        image.save(data, format="PNG")
        start = perf_counter()
        actual, warnings, _ = recognize_image(data.getvalue())
        reference, hypothesis = normalize(expected), normalize(actual)
        corpus.append({"name": name, "text": actual, "kind": kind, "due": due,
                       "characterEdits": distance(reference, hypothesis), "characters": len(reference),
                       "seconds": round(perf_counter() - start, 3), "warnings": warnings})
    measured = subprocess.run(
        ["node", "--input-type=module", "-e", """
         import fs from 'node:fs';
         import {recognize} from './frontend/js/recognition.js';
         const rows=JSON.parse(fs.readFileSync(0,'utf8'));
         for(const row of rows){
          const actions=recognize(row.text,{base:'2027-01-04',document:true}).actions;
          row.actionKinds=actions.map(action=>action.kind);
          row.purposeCorrect=row.kind?actions.length===1&&actions[0].kind===row.kind:actions.length===0;
          row.deadlineCorrect=row.due==null?null:actions.some(action=>action.kind===row.kind&&action.due===row.due);
          row.falseReminder=row.kind==null&&actions.some(action=>action.selected);
         }
         process.stdout.write(JSON.stringify(rows));
        """], input=json.dumps(corpus), text=True, encoding="utf8", capture_output=True, check=True, cwd=ROOT)
    corpus = json.loads(measured.stdout)
    for row in corpus:
        print(json.dumps(row, ensure_ascii=True))
    total = sum(row["characters"] for row in corpus)
    errors = sum(row["characterEdits"] for row in corpus if row["characters"])
    print(json.dumps({"characterErrorRate": [errors, total],
                      "purpose": [sum(row["purposeCorrect"] for row in corpus), len(corpus)],
                      "deadlines": [sum(row["deadlineCorrect"] is True for row in corpus),
                                    sum(row["deadlineCorrect"] is not None for row in corpus)],
                      "falseRemindersOnNegative": [sum(row["falseReminder"] for row in corpus),
                                                   sum(row["kind"] is None for row in corpus)]}))


if __name__ == "__main__":
    main()

