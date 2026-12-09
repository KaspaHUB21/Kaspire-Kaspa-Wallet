import type { Kcc20PaymentPlan } from './kcc20Plan';

type LegacyPlan = {
  compoundSender?: string; covenantId?: string; to?: string; amount?: unknown;
  afterCompound?: { transactionId?: string }; finalPayment?: { transactionId?: string };
};
type Journals = {
  pendingKcc20Plans?: Record<string, Kcc20PaymentPlan>;
  pendingKcc20Compound?: LegacyPlan;
};

/** Snapshot identifier contains no signed transaction bytes. */
export function kcc20AbortKey(sender: string, journals: Journals) {
  const plan = journals.pendingKcc20Plans?.[sender];
  const old = journals.pendingKcc20Compound;
  if (plan?.sender === sender) {
    return JSON.stringify(['plan', sender, plan.reviewHash, plan.createdAt, plan.nextStep,
      Array.isArray(plan.transactions) ? plan.transactions.map(t => t?.transactionId ?? null) : null,
      legacyMatches(old, plan) ? legacyKey(old!) : null]);
  }
  return old?.compoundSender === sender ? JSON.stringify(legacyKey(old)) : null;
}

function legacyKey(old: LegacyPlan) {
  return ['legacy', old.compoundSender, old.covenantId, old.to, String(old.amount),
    old.afterCompound?.transactionId, old.finalPayment?.transactionId];
}

function legacyMatches(old: LegacyPlan | undefined, plan: Kcc20PaymentPlan): boolean {
  return !!old && !!plan.operation && old.compoundSender === plan.sender &&
    old.covenantId === plan.operation.covenantId && old.to === plan.operation.recipient &&
    String(old.amount) === String(plan.operation.amount);
}

/** Called under the same lock as KCC20 submission, checkpointing and resume. */
export function abortKcc20Journal(sender: string, journals: Journals, expected: unknown) {
  const key = kcc20AbortKey(sender, journals);
  if (!key || key !== expected) throw Error('The saved KCC20 transfer changed. Refresh and review it again.');
  const plans = { ...journals.pendingKcc20Plans };
  const plan = plans[sender];
  delete plans[sender];
  const old = journals.pendingKcc20Compound;
  return {
    pendingKcc20Plans: plans,
    // Both keys are written in one operation; never remove another wallet's
    // continuation or a different legacy transfer.
    pendingKcc20Compound: plan ? legacyMatches(old, plan) ? null : old ?? null : null,
  };
}
