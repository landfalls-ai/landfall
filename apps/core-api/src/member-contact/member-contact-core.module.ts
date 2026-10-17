// member-contact-core.module.ts — the contact details SERVICE only
// (specs/20261017-oncall-contact-details). Imported by the paging send sites
// (OnCallModule) and by SCIM deprovision, which erases a member's details in
// its own transaction (plan.md M1). Kept apart from the routes so neither
// importer pulls in the onboarding module the controllers need.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { MemberContactService } from './member-contact.service';

@Module({
  imports: [AuditModule],
  providers: [MemberContactService],
  exports: [MemberContactService],
})
export class MemberContactCoreModule {}
