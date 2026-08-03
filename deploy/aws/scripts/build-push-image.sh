#!/usr/bin/env bash
# Build + push one service's Docker image to ECR. Called from two places, deliberately kept
# identical between them: Terraform's `null_resource.build_push_app` (modules/app_instance/
# images.tf), and .github/workflows/deploy-aws-dev.yml's `build-push` job. Before this script
# existed the two call sites were on track to duplicate this logic independently — this repo has
# already been burned once by two deploy-adjacent code paths silently drifting apart (see
# images.tf's header comment on `app_source_revision`), so there is exactly one place this is
# written down.
#
# Usage: build-push-image.sh <service> <dockerfile> <ecr-repo-url> <aws-region> <repo-root> [<extra-tag>]
#   service      e.g. core-api           — used only in log output
#   dockerfile   repo-root-relative path, e.g. deploy/docker/core-api.Dockerfile
#   ecr-repo-url e.g. 692539599137.dkr.ecr.us-east-1.amazonaws.com/landfall-dev-core-api
#   aws-region   e.g. us-east-1
#   repo-root    absolute path to the monorepo root (the Dockerfiles' `COPY . .` build context)
#   extra-tag    optional — pushed IN ADDITION to :latest. CI passes the git SHA here for
#                traceability (which commit is actually running); Terraform's own call omits it,
#                so its behavior is byte-for-byte unchanged from before this script existed.
set -euo pipefail

service="$1"
dockerfile="$2"
ecr_repo_url="$3"
aws_region="$4"
repo_root="$5"
extra_tag="${6:-}"

echo "Building ${service} from ${dockerfile}..."

# All 4 services share ONE registry hostname, and Terraform's `for_each` runs their local-exec
# provisioners concurrently — so on a machine using the macOS keychain credential helper, two
# `docker login`s can race to write the SAME keychain entry and one loses with "The specified item
# already exists in the keychain (-25299)". Retrying is correct (not papering over a real failure):
# the credential itself is fine, this is a transient write race, and by the second attempt the
# other process's write has usually already landed. CI never hits this — each matrix job gets its
# own isolated runner, so there is nothing to race with.
for attempt in 1 2 3; do
  if aws ecr get-login-password --region "$aws_region" \
    | docker login --username AWS --password-stdin "$ecr_repo_url"; then
    break
  fi
  if [ "$attempt" = 3 ]; then
    echo "docker login failed after ${attempt} attempts" >&2
    exit 1
  fi
  sleep "$((attempt * 2))"
done

# Every app instance in this deploy path is Graviton/ARM (t4g.small dev, t4g.medium prod —
# research.md Decision 1; modules/app_instance/main.tf's AMI filter is hardcoded to arm64).
# `docker build` targets the HOST's architecture by default, not the target instance's — on an
# arm64 Mac that happens to match, on GitHub's amd64 `ubuntu-latest` runners it does not, and the
# mismatch fails silently at push time (ECR accepts any architecture) and loudly only once the
# instance tries to run it: "exec format error", every container crash-looping. `buildx build
# --platform linux/arm64 --push` is explicit regardless of the host, and pushes directly (`--push`)
# rather than `docker build` + a separate `docker push`, since a cross-arch image built without a
# matching native engine can't always be `docker load`ed to push from there. CI's caller runs on a
# NATIVE arm64 GitHub-hosted runner (ubuntu-24.04-arm) — QEMU cross-compilation was tried first and
# reverted: emulating core-api's build ran past 45 minutes and was cancelled. On a native arm64 host
# (that runner, or this script's other caller — an operator's Apple Silicon Mac) this command needs
# no emulation at all, which is also what keeps it fast.
tag_args=(-t "${ecr_repo_url}:latest")
if [ -n "$extra_tag" ]; then
  tag_args+=(-t "${ecr_repo_url}:${extra_tag}")
fi

docker buildx build --platform linux/arm64 --push \
  "${tag_args[@]}" \
  -f "${repo_root}/${dockerfile}" \
  "$repo_root"

echo "Pushed ${service} -> ${ecr_repo_url}:latest${extra_tag:+ (+:${extra_tag})}"
