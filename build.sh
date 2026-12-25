#!/bin/sh
# Build and push the console image as docker-hub.gitee.work/gitee-test/<name>:<tag>.
# Usage: DRY_RUN=true sh kubecube-front/build.sh

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

REGISTRY="${REGISTRY:-docker-hub.gitee.work}"
NAMESPACE="${NAMESPACE:-gitee-test}"
REGISTRY_USER="${REGISTRY_USER:-gitee}"
REGISTRY_PASSWORD="${REGISTRY_PASSWORD:-gitee}"
PLATFORMS="${PLATFORMS:-linux/amd64,linux/arm64}"
PUSH="${PUSH:-true}"
DRY_RUN="${DRY_RUN:-false}"
BUILDX_BUILDER="${BUILDX_BUILDER:-}"

IMAGE_NAME="${IMAGE_NAME:-frontend}"
TAG="${TAG:-v1.3.12-multi}"
VITE_BRAND_NAME="${VITE_BRAND_NAME:-KubeCube}"
DOCKER_HUB_MIRROR="${DOCKER_HUB_MIRROR:-}"
DOCKER_HUB_MIRROR="${DOCKER_HUB_MIRROR%/}"
NODE_IMAGE="${NODE_IMAGE:-${DOCKER_HUB_MIRROR:+${DOCKER_HUB_MIRROR}/library/node:24-alpine}}"
NGINX_IMAGE="${NGINX_IMAGE:-${DOCKER_HUB_MIRROR:+${DOCKER_HUB_MIRROR}/library/nginx:1.27}}"
NPM_REGISTRY="${NPM_REGISTRY:-}"

TARGET_IMAGE="${REGISTRY}/${NAMESPACE}/${IMAGE_NAME}:${TAG}"
DOCKERFILE="${SCRIPT_DIR}/Dockerfile.multiarch"
CONTEXT="${SCRIPT_DIR}"

ensure_buildx_builder() {
  if docker buildx inspect 2>/dev/null | grep -q '^Driver:[[:space:]]*docker-container$'; then
    return 0
  fi
  if ! docker buildx inspect kubecube-multiarch >/dev/null 2>&1; then
    docker buildx create --name kubecube-multiarch --driver docker-container >/dev/null
  fi
  docker buildx use kubecube-multiarch
}

case "${PUSH}" in
  true)
    OUTPUT_FLAG=--push
    ;;
  false)
    case "${PLATFORMS}" in
      *,*)
        echo "error: multi-platform builds require PUSH=true (PLATFORMS=${PLATFORMS})" >&2
        exit 1
        ;;
    esac
    OUTPUT_FLAG=--load
    ;;
  *)
    echo "error: PUSH must be true or false (got '${PUSH}')" >&2
    exit 1
    ;;
esac

set -- buildx build --platform "${PLATFORMS}"
if [ -n "${BUILDX_BUILDER}" ]; then
  set -- "$@" --builder "${BUILDX_BUILDER}"
fi
set -- "$@" --build-arg "VITE_BRAND_NAME=${VITE_BRAND_NAME}"
if [ -n "${NODE_IMAGE}" ]; then
  set -- "$@" --build-arg "NODE_IMAGE=${NODE_IMAGE}"
fi
if [ -n "${NGINX_IMAGE}" ]; then
  set -- "$@" --build-arg "NGINX_IMAGE=${NGINX_IMAGE}"
fi
if [ -n "${NPM_REGISTRY}" ]; then
  set -- "$@" --build-arg "NPM_REGISTRY=${NPM_REGISTRY}"
fi
set -- "$@" -f "${DOCKERFILE}" -t "${TARGET_IMAGE}" "${OUTPUT_FLAG}" "${CONTEXT}"

if [ "${DRY_RUN}" = "true" ]; then
  printf 'DRY_RUN: target image: %s\n' "${TARGET_IMAGE}"
  if [ "${PUSH}" = "true" ]; then
    printf 'DRY_RUN: printf '\''%%s\\n'\'' "$REGISTRY_PASSWORD" | docker login %s -u %s --password-stdin\n' "${REGISTRY}" "${REGISTRY_USER}"
  fi
  printf 'DRY_RUN: docker'
  for arg in "$@"; do
    printf ' %s' "${arg}"
  done
  printf '\n'
  exit 0
fi

[ -f "${DOCKERFILE}" ] || {
  echo "error: Dockerfile not found: ${DOCKERFILE}" >&2
  exit 1
}

if [ "${PUSH}" = "true" ]; then
  if [ -z "${BUILDX_BUILDER}" ]; then
    ensure_buildx_builder
  fi
  printf '%s\n' "${REGISTRY_PASSWORD}" | docker login "${REGISTRY}" -u "${REGISTRY_USER}" --password-stdin
fi

docker "$@"
