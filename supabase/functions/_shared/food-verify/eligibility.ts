export interface EligibilityInput {
  quickMacro?: boolean;
  signedIn: boolean;
  consent: boolean;
}

export function isEligible(input: EligibilityInput): boolean {
  return input.quickMacro !== true && input.signedIn && input.consent;
}
