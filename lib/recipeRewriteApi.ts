import { api } from './api';
import type { StepRewriteRequest } from '@/domain/recipe/stepRewrite';

export type StepRewriteResult = {
  instructions: unknown[];
  /** LLM-suggested title for the modified dish, or null to keep the current one. */
  newTitle: string | null;
};

const responseSchema = {
  parse(input: unknown): { modifiedInstructions: unknown[]; newTitle?: string | null } {
    const body = input as { modifiedInstructions?: unknown; newTitle?: unknown } | null;
    if (!body || !Array.isArray(body.modifiedInstructions)) {
      throw new Error('Invalid format for modified instructions.');
    }
    return {
      modifiedInstructions: body.modifiedInstructions,
      newTitle: typeof body.newTitle === 'string' ? body.newTitle : null,
    };
  },
};

/** Rewrites recipe steps for ingredient swaps/removals (and their amounts at the new scale). */
export async function rewriteSteps(request: StepRewriteRequest): Promise<StepRewriteResult> {
  const result = await api('/api/recipes/modify-instructions', {
    method: 'POST',
    body: request,
    schema: responseSchema,
    // LLM call: allow well past the default 30s.
    timeoutMs: 90_000,
  });
  const title = result.newTitle?.trim();
  return { instructions: result.modifiedInstructions, newTitle: title ? title : null };
}
