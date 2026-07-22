import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/** A single zod validation issue (structural — avoids a direct zod dep). */
interface SchemaIssue {
  path: Array<string | number>;
  message: string;
}

/** Result of `safeParse` (structural subset of zod's SafeParseReturnType). */
type SafeParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: SchemaIssue[] } };

/**
 * The minimal surface of a `@landfall/contracts` zod schema this pipe needs.
 * Typed structurally so core-api need not depend on `zod` directly.
 */
export interface ParsableSchema<T> {
  safeParse(value: unknown): SafeParseResult<T>;
}

/**
 * Validates and coerces a request payload against a `@landfall/contracts` zod
 * schema, throwing a 400 `BadRequestException` with a compact issue list on
 * failure. Instantiated per-parameter, e.g.
 * `@Body(new ZodValidationPipe(MagicLinkRequestSchema))`.
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform {
  constructor(private readonly schema: ParsableSchema<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      });
    }
    return result.data;
  }
}
