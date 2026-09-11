# Quickstart: Guard the AWS endpoint override

## 1. A forbidden `endpoint` is refused before STS is dialled

1. Configure (or construct the adapter directly in a test) an AWS connection with
   `endpoint: "http://169.254.169.254/"` (or any loopback/private/link-local address).
2. Call `verify()`.
3. **Expect**: refusal naming the endpoint as the problem, visibly different from an AWS credential
   error; no socket opens (assert via the `tenant-isolation.spec.ts`-style `requestHandler` interception).

## 2. The same endpoint is refused on every CloudWatch-family client

1. Build a `CloudWatchPlugin` with the same forbidden `endpoint`.
2. Invoke a metrics, logs, CloudTrail, load-balancer, and ECS operation — one per underlying client.
3. **Expect**: all five refused before any socket opens; each read presents as "source unavailable"
   through `PluginRegistry.invoke()`'s existing catch-and-wrap, never an unhandled exception.

## 3. GuardDuty, Security Hub, and WAFv2 (both regions) are independently covered

1. Repeat step 2's shape for each of the three remaining plugins (WAFv2 twice — regional and
   CloudFront-scoped).
2. **Expect**: identical refusal behavior, proving the guard is not specific to `CloudWatchPlugin`.

## 4. A genuine AWS authentication failure keeps its own message

1. Point `verify()` at a real, permitted endpoint (or blank — real AWS) with an invalid access key.
2. **Expect**: AWS's own error text, unchanged from today, visibly different from case 1's refusal shape.

## 5. LocalStack / feature 036's hosted sandbox still works

1. Run the existing LocalStack-backed dev/CI flows (feature 046's own test fixtures) unmodified.
2. **Expect**: all pass exactly as before — the dev/CI exemption from story #332 covers this guard too.

## 6. A blank `endpoint` is never evaluated

1. Configure AWS with no `endpoint` (the common case).
2. **Expect**: zero added latency, zero DNS resolution for this check, identical behavior to today.
