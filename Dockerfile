# NashikVal AI - one container: builds the web interface, then serves it from the FastAPI backend.
# Works on Hugging Face Spaces (port 7860) and on hosts that set $PORT (e.g. Render).

# 1) Build the web interface
FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2) Python API, which also serves the built interface
FROM python:3.12-slim
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user PATH=/home/user/.local/bin:$PATH PYTHONUNBUFFERED=1
WORKDIR /home/user/app
COPY --chown=user backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir --user -r backend/requirements.txt
COPY --chown=user backend/ backend/
COPY --chown=user --from=ui /ui/dist frontend/dist
WORKDIR /home/user/app/backend
# Train once while building, so the app starts instantly
RUN python -c "from app import ml; ml.train()"
EXPOSE 7860
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
