// signals-proxy-grant.module.ts — feature 20260823-105523.
//
// Deliberately its own tiny module rather than folded into `SignalsModule` or
// `EdgeModule` directly. `SignalsController.invoke` (in `SignalsModule`) needs
// `SignalsProxyGrantService` to CHECK a grant; `EdgeService.join`/`leave` (in
// `EdgeModule`) needs it to MINT/revoke one. Importing `SignalsModule` into
// `EdgeModule` (or vice versa) would add a new module-edge to a graph
// `edge.module.ts`'s own header comment already documents as cycle-prone
// (EdgeModule → TriggersModule → DiagnosisModule → VettingModule →
// EdgeModule). `SignalsProxyGrantService` depends on nothing but the global
// `PrismaService`, so giving it its own leaf module lets both sides import it
// with zero new cycle risk.
import { Module } from '@nestjs/common';
import { SignalsProxyGrantService } from './signals-proxy-grant.service';

@Module({
  providers: [SignalsProxyGrantService],
  exports: [SignalsProxyGrantService],
})
export class SignalsProxyGrantModule {}
