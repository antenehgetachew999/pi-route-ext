FROM node:22-bookworm-slim

ARG PI_VERSION=1.8.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    python3 \
    && rm -rf /var/lib/apt/lists/*

# Install pinned Pi coding agent globally
RUN npm install -g "@earendil-works/pi-coding-agent@${PI_VERSION}" --no-audit --no-fund \
    && npm cache clean --force

WORKDIR /workspace

CMD ["bash"]
