#!/bin/bash
# Seed demo AWS resources into LocalStack for feature-007 remediation (run once
# LocalStack is ready). Best-effort: each call is guarded so the container still
# starts even if a service op is unsupported on the LocalStack edition in use.
# Demo creds only (test/test) — NEVER production.
set -u
export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_DEFAULT_REGION=us-east-1
CLUSTER=landfall-demo
SERVICE=origin

echo "[seed] creating demo ECS cluster + service ($CLUSTER/$SERVICE)"
awslocal ecs create-cluster --cluster-name "$CLUSTER" >/dev/null 2>&1 || true
awslocal ecs register-task-definition \
  --family origin \
  --container-definitions '[{"name":"origin","image":"nginx:alpine","memory":128}]' >/dev/null 2>&1 || true
awslocal ecs create-service \
  --cluster "$CLUSTER" --service-name "$SERVICE" \
  --task-definition origin --desired-count 2 >/dev/null 2>&1 || true

echo "[seed] creating demo CloudFront distribution"
awslocal cloudfront create-distribution \
  --origin-domain-name origin.landfall-demo.internal >/dev/null 2>&1 || true

echo "[seed] done (best-effort). Remediation actions rollback-origin / restart-service /"
echo "[seed] scale-service target ECS $CLUSTER/$SERVICE; invalidate-cache targets CloudFront."
