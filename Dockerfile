FROM python:3.14-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LIFEGRAPH_ENV=production \
    LIFEGRAPH_DATA=/var/lib/lifeos \
    LIFEGRAPH_HOST=0.0.0.0
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 lifeos \
    && useradd --system --uid 10001 --gid lifeos --no-create-home lifeos \
    && install -d -o lifeos -g lifeos /var/lib/lifeos

COPY requirements.txt requirements-push.txt requirements-qr.txt requirements-postgres.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt -r requirements-push.txt -r requirements-qr.txt -r requirements-postgres.txt
COPY database.py workspace_store.py migrate_to_postgres.py migration_preflight.py deployment.py lifegraph_security.py notification_push.py pdf_studio.py privacy_vault.py recognition_ocr.py reminder_scheduler.py search_index.py server.py ./
COPY frontend/ frontend/
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:'+os.getenv('PORT','8000')+'/api/ready', headers={'Host':os.getenv('LIFEGRAPH_HEALTH_HOST','127.0.0.1')}), timeout=6).close()"]
CMD ["python", "server.py"]
