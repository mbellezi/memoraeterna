# syntax=docker/dockerfile:1
# Import lab image (linux/arm64): the Docling sidecar's pinned Python runtime, models and the
# pure-JS runtime dependencies of @app/conversion. No repository code is baked in: the lab's bundle
# and docling_sidecar.py are mounted read-only at run time. The network is used only while building.
# Build it with `node scripts/import-lab/lab.mjs build-image`, which assembles the build context.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

# The same python-build-standalone release as the darwin sidecar (runtime-manifest.json), built
# for linux aarch64; the checksum comes from that release's SHA256SUMS.
ARG PYTHON_URL=https://github.com/astral-sh/python-build-standalone/releases/download/20260408/cpython-3.13.13%2B20260408-aarch64-unknown-linux-gnu-install_only.tar.gz
ARG PYTHON_SHA256=85f69fa35d1c83e79da1d2f01b70ee409ee4c6523275049aa8294e5b01709d8e
ARG NODE_VERSION=24.24.0
ARG NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
# Only torch and torchvision come from PyTorch's CPU index: the PyPI linux wheels pull in CUDA.
# Every other pin is a wheel, except antlr4-python3-runtime and pylatexenc, which PyPI ships only
# as pure-Python sources (the darwin build builds them from source too).
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONNOUSERSITE=1

# libgl1 and libglib2.0-0: the shared libraries opencv-python loads on import. media-types: the
# /etc/mime.types Python's mimetypes reads; without it docling-core rejects application/epub+zip
# (macOS has /etc/apache2/mime.types, which the darwin sidecar relies on the same way).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils libgl1 libglib2.0-0 \
      media-types \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL "$PYTHON_URL" -o /tmp/python.tar.gz \
 && echo "$PYTHON_SHA256  /tmp/python.tar.gz" | sha256sum -c - \
 && mkdir -p /opt/docling \
 && tar -xzf /tmp/python.tar.gz -C /opt/docling --strip-components=1 \
 && rm /tmp/python.tar.gz

RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-arm64.tar.xz" -o /tmp/node.tar.xz \
 && echo "$NODE_SHA256  /tmp/node.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/node \
 && tar -xJf /tmp/node.tar.xz -C /opt/node --strip-components=1 \
 && rm /tmp/node.tar.xz

ENV PATH=/opt/node/bin:/opt/docling/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

COPY requirements-darwin-arm64.lock runtime-manifest.json /opt/docling/build/
RUN python3.13 -m pip install --no-cache-dir --no-compile --only-binary=:all: --no-deps \
      --index-url "$TORCH_INDEX" "torch==2.13.0" "torchvision==0.28.0" \
 && python3.13 -m pip install --no-cache-dir --no-compile --only-binary=:all: \
      --no-binary=antlr4-python3-runtime,pylatexenc \
      --requirement /opt/docling/build/requirements-darwin-arm64.lock \
 && python3.13 -m pip freeze --all > /opt/docling/pip-freeze.txt \
 && python3.13 -m compileall -q -j 0 /opt/docling/lib > /dev/null

# The models at the darwin sidecar's revisions, laid out as scripts/build-docling-sidecar.mjs does.
RUN HF_HOME=/tmp/hf-build HF_HUB_DISABLE_TELEMETRY=1 python3.13 - <<'PY'
import json
from huggingface_hub import snapshot_download

definition = json.load(open("/opt/docling/build/runtime-manifest.json"))
target = next(t for t in definition["platformArtifacts"] if t["platform"] == "darwin-arm64")
for model in target["models"]:
    if "/" not in model["repository"]:
        continue
    snapshot_download(
        repo_id=model["repository"],
        revision=model["revision"],
        local_dir="/opt/docling/artifacts/" + model["repository"].replace("/", "--"),
    )
PY
RUN HF_HOME=/tmp/hf-build HF_HUB_DISABLE_TELEMETRY=1 \
      docling-tools models download rapidocr --output-dir /opt/docling/artifacts --quiet \
 && rm -rf /tmp/hf-build /opt/docling/artifacts/*/.cache

# The runtime dependencies of @app/conversion, at the versions and integrity hashes of the repo's
# package-lock.json (lab.mjs copies that lock's subset into the build context).
COPY node-deps/package.json node-deps/package-lock.json /lab/
RUN cd /lab && npm ci --ignore-scripts --omit=dev --no-audit --no-fund && rm -rf /root/.npm

COPY models-summary.mjs /opt/docling/build/
RUN node /opt/docling/build/models-summary.mjs /opt/docling > /opt/docling/models-summary.json

RUN groupadd -g 10001 lab \
 && useradd -u 10001 -g 10001 -M -d /tmp/lab-home -s /bin/bash lab \
 && mkdir -p /lab/bundle /lab/sidecar /lab/corpus /lab/gold /lab/out /lab/cache \
 && touch /lab/manifest.json /lab/sidecar/docling_sidecar.py

USER 10001:10001
WORKDIR /lab
