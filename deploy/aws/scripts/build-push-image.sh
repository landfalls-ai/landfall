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
# `docker build` targets the HOST's architecture by default, not the target instance's — explicit
# `--platform linux/arm64` keeps that true regardless of the host's own architecture (CI's runner
# is native arm64 as of 2026-08-03 — ubuntu-24.04-arm, no QEMU — but this script's other caller, an
# operator's machine, might be amd64 or arm64 depending who's running `terraform apply`). `--push`
# rather than a separate `docker build` + `docker push`: a cross-arch image built via QEMU
# emulation (should this ever run on a non-matching host again) can't be `docker load`ed into the
# local engine to push from there, so building directly-to-registry is the one command that works
# in both the matching- and mismatched-architecture case alike.
tag_args=(-t "${ecr_repo_url}:latest")
if [ -n "$extra_tag" ]; then
  tag_args+=(-t "${ecr_repo_url}:${extra_tag}")
fi

# `BUILDX_CACHE=gha` (set only by deploy-aws-dev.yml, never by Terraform's call) turns on
# buildx's GitHub Actions cache backend — ACTIONS_CACHE_URL/ACTIONS_RUNTIME_TOKEN, which it
# needs, only exist inside a GitHub Actions job, so this is silently absent (byte-for-byte the
# same command as before) for an operator's local `terraform apply`, per this script's own
# header comment on staying identical between callers.
#
# `BUILDX_CACHE=local` (a self-hosted runner, 2026-10-03) keeps the layer cache in a folder on
# the machine, `${BUILDX_CACHE_DIR}/<service>`. A local cache only ever grows when it is written
# in place, so each build writes a fresh copy beside it and the copy replaces the old one once
# the build has succeeded.
cache_args=()
local_cache_dir=""
if [ "${BUILDX_CACHE:-}" = "gha" ]; then
  cache_args=(--cache-from "type=gha,scope=${service}" --cache-to "type=gha,scope=${service},mode=max")
elif [ "${BUILDX_CACHE:-}" = "local" ] && [ -n "${BUILDX_CACHE_DIR:-}" ]; then
  local_cache_dir="${BUILDX_CACHE_DIR}/${service}"
  mkdir -p "$BUILDX_CACHE_DIR"
  rm -rf "${local_cache_dir}.new"
  cache_args=(--cache-to "type=local,dest=${local_cache_dir}.new,mode=max")
  if [ -d "$local_cache_dir" ]; then
    cache_args+=(--cache-from "type=local,src=${local_cache_dir}")
  fi
fi

# `"${cache_args[@]}"` on a genuinely empty array throws "unbound variable" under `set -u` on
# bash < 4.4 — which is what an operator's Mac actually has (`/bin/bash` ships 3.2, Apple having
# stayed on the last GPLv2 release; confirmed live, 2026-08-07, mid-incident: this exact line
# took down `terraform apply`'s app-instance replacement after the OLD instance was already
# destroyed, so `dev` had no instance running at all until this was fixed and re-applied). Bash
# 4.4+ (every GitHub Actions runner) handles a bare empty-array expansion fine, which is why CI
# never hit this. `${arr[@]+"${arr[@]}"}` is the portable idiom: the parameter-expansion `+` only
# substitutes when the array is SET (has at least the empty declaration), so an empty array
# expands to nothing instead of tripping nounset, on any bash version.
docker buildx build --platform linux/arm64 --push \
  "${tag_args[@]}" \
  ${cache_args[@]+"${cache_args[@]}"} \
  -f "${repo_root}/${dockerfile}" \
  "$repo_root"

if [ -n "$local_cache_dir" ] && [ -d "${local_cache_dir}.new" ]; then
  rm -rf "$local_cache_dir"
  mv "${local_cache_dir}.new" "$local_cache_dir"
fi

echo "Pushed ${service} -> ${ecr_repo_url}:latest${extra_tag:+ (+:${extra_tag})}"
