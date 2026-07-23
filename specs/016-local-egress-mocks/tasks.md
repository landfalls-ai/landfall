# Tasks: Local Egress Mocks (016)
- [x] T001 MockHttpCommsAdapter (libs/comms) — POST to a configured webhook; injectable fetch; unit-tested
- [x] T002 COMMS_WEBHOOK_URL config + AppConfigService.commsWebhookUrl; CommsService registers the mock adapter when set
- [x] T003 comms lib unit test (adapter posts body / reports failure)
- [x] T004 booted integration test: draft→approve→send reaches an in-process local mock (RAN GREEN)
- [ ] T005 (optional dev) add a compose mock-webhook service for manual local runs
- [x] T006 paging (011) rides the same comms egress → covered by the mock adapter (approval-gated)
