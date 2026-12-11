/**
 * The control port's request size, in one leaf module with no imports: the server applies it (`server/http.ts`),
 * and the mic's record cap is derived from it (`security/layer/contract.ts`), so the two can never disagree.
 * Control requests, especially the test doors retained in rings, are small. Document saves opt out per route.
 */
export const CONTROL_BODY_LIMIT_BYTES = 32 * 1024;
