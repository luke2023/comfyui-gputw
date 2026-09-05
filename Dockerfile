# ComfyUI container image for the gputw service.
# amd64-only. Build with `docker buildx build --platform=linux/amd64 ...`.
# Pin a ComfyUI release at build time via COMFYUI_VERSION.
#
# Built on gputw/pytorch (which is FROM gputw/ubuntu-base) so the whole
# CUDA + Python + torch foundation is SHARED with the other gputw images
# instead of duplicated: on a worker that already caches the base tree, this
# image adds only the ComfyUI-specific layers. Building standalone from
# nvidia/cuda instead cost ~19GB of un-shared base per node. The gputw base
# also already ships the colored interactive prompt, so it is inherited here
# (no per-image .bashrc tweak needed). BASE_IMAGE is overridable for anyone
# building outside the gputw master, but must be a torch-provisioned base.

ARG COMFYUI_VERSION=v0.34.0
ARG COMFYUI_PORT=8080
ARG COMFYUI_CPU=0
ARG BASE_IMAGE=gputw/pytorch:latest

FROM ${BASE_IMAGE}

ARG COMFYUI_VERSION
ARG COMFYUI_PORT
ARG COMFYUI_CPU
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    COMFYUI_HOME=/opt/comfyui \
    COMFYUI_PORT=${COMFYUI_PORT} \
    COMFYUI_CPU=${COMFYUI_CPU} \
    HF_HUB_ENABLE_HF_TRANSFER=1

# ComfyUI-only OS deps not already in the base: libgl/libsm/libxext for
# Pillow/OpenCV, ffmpeg for video custom nodes (e.g. VideoHelperSuite), unzip
# for fetching the ComfyUI release. python3/pip, curl, wget and git come from
# gputw/ubuntu-base.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgl1 libglib2.0-0 libsm6 libxext6 libxrender1 \
        ffmpeg unzip \
    && rm -rf /var/lib/apt/lists/*

# Fetch ComfyUI source as a zip — no .git history, smaller download and build context.
WORKDIR /opt
RUN curl -fsSL -o comfyui.zip \
        https://github.com/Comfy-Org/ComfyUI/archive/refs/tags/${COMFYUI_VERSION}.zip \
    && unzip -q comfyui.zip \
    && mv ComfyUI-${COMFYUI_VERSION#v} ${COMFYUI_HOME} \
    && rm comfyui.zip

WORKDIR ${COMFYUI_HOME}

# The GPU torch/vision/audio stack is already baked into gputw/pytorch. Pin
# those exact versions as a constraint and strip torch from ComfyUI's
# requirements so pip installs everything else WITHOUT swapping the working
# torch build (a downgrade here breaks CUDA support). Manager's requirements
# install under the same constraint.
RUN pip freeze | grep -iE '^(torch|torchvision|torchaudio)==' > /tmp/torch-constraints.txt || true \
    && grep -Ev '^(torch|torchvision|torchaudio)([=<>! ]|$)' requirements.txt > /tmp/comfyui-requirements.txt \
    && pip install --no-cache-dir -c /tmp/torch-constraints.txt -r /tmp/comfyui-requirements.txt \
    && pip install --no-cache-dir -c /tmp/torch-constraints.txt -r manager_requirements.txt \
    && pip install --no-cache-dir hf hf-transfer \
    && rm -f /tmp/torch-constraints.txt /tmp/comfyui-requirements.txt

EXPOSE ${COMFYUI_PORT}

# gputw should mount model / output volumes at these paths so artifacts survive restarts.
VOLUME ["/opt/comfyui/models", "/opt/comfyui/output"]

HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
    CMD curl -fsS http://localhost:${COMFYUI_PORT}/system_stats || exit 1

# shell form so ${COMFYUI_PORT} and ${COMFYUI_CPU} get substituted; python still handles SIGTERM via sh.
# COMFYUI_CPU=1 forces ComfyUI's --cpu flag so the image can boot on a host without a GPU (smoke test only).
CMD python3 main.py --listen 0.0.0.0 --port ${COMFYUI_PORT} $([ "${COMFYUI_CPU}" = "1" ] && echo --cpu)
