FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=5517 \
    LF_DB=/data/lostfound.db

WORKDIR /app
COPY server.py index.html admin.html styles.css app.js match.js i18n.js icon.png ./
COPY seed_photos ./seed_photos

VOLUME /data
EXPOSE 5517
CMD ["python", "server.py"]
